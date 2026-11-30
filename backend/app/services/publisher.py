"""Automatic publishing for Page/Telegram (spec M09/M11, §10.2) via jobs + outbox.

- Claim: SCHEDULED → PUBLISHING with a conditional UPDATE (one claimer), job + outbox in the same transaction.
- Worker: re-run the guard, COMMIT, then call the provider with no open transaction, then record the outcome.
- rate_limited/transient(connect) → bounded backoff honoring Retry-After; unknown (timeout/5xx) → UNKNOWN, no retry;
  auth_error → pause destination + alert; permanent → FAILED.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.connectors.providers import SAFE_RETRY, ProviderUnavailable, PublishRequest, PublishResult, get_provider
from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import conflict, invalid
from app.models import Destination, Job, Media, OutboxEvent, Post, PublishAttempt
from app.services import audit
from app.services import posts as psvc
from app.services.banner import media_path
from app.services.jobs import handler
from app.services.notifications import notify

log = logging.getLogger("app.publisher")
MAX_BACKOFF = 900


def claim_for_publish(db: Session, post: Post, now: datetime) -> Job | None:
    res = db.execute(update(Post).where(Post.id == post.id, Post.status == "SCHEDULED")
                     .values(status="PUBLISHING", updated_at=now, version=Post.version + 1)
                     .execution_options(synchronize_session=False))
    if (res.rowcount or 0) != 1:
        return None
    return _enqueue(db, post.id, attempt_hint=_attempts(db, post.id) + 1, delay=0, now=now)


def _attempts(db: Session, post_id: int) -> int:
    return db.scalar(select(func.count(PublishAttempt.id)).where(PublishAttempt.post_id == post_id)) or 0


def _enqueue(db: Session, post_id: int, attempt_hint: int, delay: int, now: datetime) -> Job:
    job = Job(type="publish_post", status="queued", payload_json={"post_id": post_id})
    db.add(job)
    db.flush()
    db.add(OutboxEvent(event_type="job.run", event_key=f"publish:{post_id}:{attempt_hint}:{job.id}", aggregate_id=str(job.id),
                       payload_json={"job_id": job.id}, next_attempt_at=now + timedelta(seconds=delay)))
    return job


def _backoff(attempt_no: int, retry_after: int | None) -> int:
    if retry_after is not None:
        return min(max(retry_after, 1), MAX_BACKOFF)
    return min(30 * (2 ** (attempt_no - 1)), MAX_BACKOFF)


@handler("publish_post")
def _job_publish(db: Session, job: Job) -> dict:
    return publish_post(db, int(job.payload_json["post_id"]))


def publish_post(db: Session, post_id: int, http_client=None, now: datetime | None = None) -> dict:
    now = now or utcnow()
    post = db.get(Post, post_id)
    if post is None or post.status != "PUBLISHING":
        return {"skipped": True, "reason": "not_publishing"}
    dest = db.get(Destination, post.destination_id)
    reasons = [r for r in psvc.guard_post(db, post, "publish", now=now) if r != "duplicate_offer"]
    if reasons:  # re-check immediately before the provider call (spec §10)
        post.status, post.last_error = "SCHEDULED", "Chặn trước khi gửi: " + ", ".join(reasons)
        db.commit()
        return {"_ok": False, "error": "guard_blocked", "reasons": reasons}
    try:
        provider = get_provider(dest, http_client)
    except ProviderUnavailable as e:
        post.status, post.last_error = "SCHEDULED", f"Provider không khả dụng: {e}"
        db.commit()
        return {"_ok": False, "error": "provider_unavailable"}
    attempt_no = _attempts(db, post.id) + 1
    attempt = PublishAttempt(post_id=post.id, attempt_no=attempt_no, provider=provider.name, started_at=now)
    db.add(attempt)
    media = db.get(Media, post.media_id) if post.media_id else None
    req = PublishRequest(post_id=post.id, body=post.body, link_url=post.link_url,
                         media_path=media_path(media.object_key) if media else None)
    db.commit()  # no transaction held during the external call (spec §3)

    try:
        result = provider.publish(req)
    except Exception as e:  # programming/provider bug: we cannot know if it was sent
        log.exception("provider crashed", extra={"post_id": post_id})
        result = PublishResult("unknown", provider_code="exception", sanitized_error=type(e).__name__)
    return record_result(db, post_id, attempt.id, result)


def record_result(db: Session, post_id: int, attempt_id: int, r: PublishResult) -> dict:
    now = utcnow()
    post = db.get(Post, post_id)
    attempt = db.get(PublishAttempt, attempt_id)
    dest = db.get(Destination, post.destination_id)
    attempt.outcome, attempt.provider_code, attempt.sanitized_error = r.outcome, r.provider_code, r.sanitized_error
    attempt.external_id, attempt.retry_after_seconds, attempt.ended_at = r.external_id, r.retry_after, now
    max_attempts = get_settings().publish_max_attempts
    if r.outcome == "published":
        post.status, post.external_post_id, post.permalink = "PUBLISHED", r.external_id, r.permalink
        post.published_at, post.evidence_level, post.last_error = now, "verified", None
    elif r.outcome in SAFE_RETRY and attempt.attempt_no < max_attempts:
        delay = _backoff(attempt.attempt_no, r.retry_after)
        post.last_error = f"{r.outcome}: thử lại sau {delay}s"
        _enqueue(db, post.id, attempt.attempt_no + 1, delay, now)
    elif r.outcome in SAFE_RETRY:
        post.status, post.last_error = "FAILED", f"{r.outcome}: hết số lần thử ({max_attempts})"
        notify(db, kind="publish_failed", severity="warning", title=f"Đăng bài #{post.id} thất bại",
               body=post.last_error, object_type="post", object_id=post.id)
    elif r.outcome == "auth_error":
        post.status, post.last_error = "SCHEDULED", "Token/quyền lỗi — kênh đã tạm dừng"
        dest.paused_reason = f"auth_error {r.provider_code}: {r.sanitized_error or ''}"[:500]
        notify(db, kind="auth_error", severity="critical", title=f"Kênh {dest.name} bị lỗi quyền/token",
               body="Kênh đã tạm dừng. Cập nhật token rồi bấm Tiếp tục.", object_type="destination", object_id=dest.id,
               dedup_key=f"auth_error:{dest.id}:{now.strftime('%Y-%m-%d')}")
        audit.record(db, actor_id=None, action="destination.auto_paused", object_type="destination", object_id=dest.id,
                     reason=r.provider_code)
    elif r.outcome == "unknown":
        post.status = "UNKNOWN"
        post.last_error = f"Không rõ kết quả ({r.provider_code}). Kiểm tra trên kênh rồi đối soát; không tự thử lại."
        notify(db, kind="publish_unknown", severity="critical", title=f"Bài #{post.id} không rõ đã đăng hay chưa",
               body=post.last_error, object_type="post", object_id=post.id)
    else:
        post.status, post.last_error = "FAILED", f"{r.provider_code}: {r.sanitized_error or ''}"[:1000]
        notify(db, kind="publish_failed", severity="warning", title=f"Đăng bài #{post.id} thất bại",
               body=post.last_error, object_type="post", object_id=post.id)
    audit.record(db, actor_id=None, action=f"post.publish_{r.outcome}", object_type="post", object_id=post.id,
                 changes={"attempt": attempt.attempt_no, "provider_code": r.provider_code, "external_id": r.external_id})
    post.updated_at = now
    db.commit()
    return {"outcome": r.outcome, "status": post.status, "_ok": r.outcome == "published" or post.status == "PUBLISHING"}


def reconcile(db: Session, post: Post, actor_id: int, outcome: str, external_id: str | None, permalink: str | None,
              note: str) -> Post:
    """Human reconciliation of UNKNOWN posts (after checking the channel)."""
    if post.status != "UNKNOWN":
        raise conflict("Chỉ đối soát bài UNKNOWN", code="invalid_state")
    if outcome == "published":
        if not (external_id or permalink):
            raise invalid("Cần external_id hoặc permalink làm bằng chứng", code="evidence_required")
        post.status, post.external_post_id, post.permalink = "PUBLISHED", external_id, permalink
        post.published_at, post.evidence_level = utcnow(), "self_reported"
    elif outcome == "not_published":
        post.status, post.last_error = "FAILED", f"Đối soát: chưa đăng. {note}"[:1000]
    else:
        raise invalid("outcome phải là published|not_published")
    audit.record(db, actor_id=actor_id, action="post.reconcile", object_type="post", object_id=post.id,
                 changes={"outcome": outcome, "external_id": external_id, "permalink": permalink}, reason=note)
    return post


def retry(db: Session, post: Post, actor_id: int, now: datetime | None = None) -> Post:
    """Only FAILED posts whose last attempt failed in a way that guarantees nothing was published."""
    now = now or utcnow()
    if post.status != "FAILED":
        raise conflict("Chỉ thử lại bài FAILED (UNKNOWN phải đối soát trước)", code="invalid_state")
    last = db.scalar(select(PublishAttempt).where(PublishAttempt.post_id == post.id).order_by(PublishAttempt.attempt_no.desc()))
    if last is not None and last.outcome not in SAFE_RETRY + ("auth_error",) and not (post.last_error or "").startswith("Đối soát"):
        raise conflict("Lỗi này không an toàn để thử lại (có thể đã đăng hoặc lỗi nội dung)", code="unsafe_retry")
    reasons = [r for r in psvc.guard_post(db, post, "publish", now=now) if r != "duplicate_offer"]
    if reasons:
        raise psvc._blocked(reasons)
    post.status, post.scheduled_at, post.last_error = "SCHEDULED", now, None
    audit.record(db, actor_id=actor_id, action="post.retry", object_type="post", object_id=post.id)
    return post
