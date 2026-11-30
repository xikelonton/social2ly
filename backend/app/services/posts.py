"""Post workflow (spec §10): DRAFT → IN_REVIEW → APPROVED → SCHEDULED → (PUBLISHING → PUBLISHED | MANUAL_READY →
MANUAL_REPORTED); REJECTED, CANCELLED, EXPIRED, FAILED, UNKNOWN. Every transition re-runs the job guard."""
from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from urllib.parse import urlsplit

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import AppError, conflict, forbidden, invalid
from app.models import (
    Approval,
    Brand,
    Campaign,
    Destination,
    Media,
    Post,
    Template,
    Voucher,
    Website,
)
from app.models.content import FINAL_POST_STATUSES
from app.services import audit, tracking
from app.services import content as csvc
from app.services import vouchers as vsvc
from app.services.settings import is_globally_paused

EDITABLE = ("DRAFT", "IN_REVIEW", "APPROVED", "SCHEDULED", "REJECTED")
# Posts that block another post of the same offer on the same destination (spec §6 dedup).
DEDUP_BLOCKING = ("DRAFT", "IN_REVIEW", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "MANUAL_READY",
                  "MANUAL_REPORTED", "UNKNOWN")
RATE_COUNTED = ("SCHEDULED", "PUBLISHING", "PUBLISHED", "MANUAL_READY", "MANUAL_REPORTED", "UNKNOWN")
INVALIDATE_ON_CHANGE = ("IN_REVIEW", "APPROVED", "SCHEDULED", "MANUAL_READY")
PENDING = ("DRAFT", "IN_REVIEW", "APPROVED", "SCHEDULED", "MANUAL_READY")
REASON_LABELS = {
    "global_pause": "Hệ thống đang dừng khẩn cấp",
    "campaign_inactive": "Chiến dịch chưa active",
    "outside_campaign_window": "Ngoài thời gian chiến dịch",
    "destination_disabled": "Kênh/nhóm đang tắt",
    "destination_not_allowed": "Nhóm chưa được xác minh cho phép đăng",
    "destination_no_affiliate": "Nhóm không cho phép affiliate",
    "destination_paused": "Kênh đang tạm dừng",
    "brand_not_allowed_destination": "Nhóm không nhận brand này",
    "brand_not_allowed_website": "Website không nhận brand này",
    "voucher_changed": "Voucher đã thay đổi sau khi tạo bài",
    "after_voucher_expiry": "Lịch đăng sau khi voucher hết hạn",
    "before_voucher_start": "Lịch đăng trước khi voucher bắt đầu",
    "not_approved": "Bài chưa được duyệt",
    "content_changed": "Nội dung khác với bản đã duyệt",
    "duplicate_offer": "Ưu đãi này đã/đang được đăng vào nhóm này",
    "rate_limited": "Vượt giới hạn số bài của nhóm",
    "past_schedule": "Thời gian đăng đã qua",
}


@dataclass
class Ctx:
    post: Post
    voucher: Voucher
    website: Website
    destination: Destination
    campaign: Campaign
    brand: Brand


def load_ctx(db: Session, post: Post) -> Ctx:
    v = db.get(Voucher, post.voucher_id)
    return Ctx(post, v, db.get(Website, post.website_id), db.get(Destination, post.destination_id),
               db.get(Campaign, post.campaign_id), db.get(Brand, v.brand_id))


def lock_destination(db: Session, destination_id: int) -> Destination:
    """Serialize dedup/rate checks per destination (row lock on MariaDB; SQLite serializes writers)."""
    return db.execute(select(Destination).where(Destination.id == destination_id).with_for_update()).scalar_one()


# ---------------- guard ----------------

def guard(db: Session, *, voucher: Voucher, website: Website, destination: Destination, campaign: Campaign,
          brand: Brand, when: datetime | None, stage: str, post: Post | None = None, now: datetime | None = None,
          paused: bool | None = None) -> list[str]:
    """Job guard (spec §10). stage ∈ create|submit|approve|schedule|manual_ready|publish. Empty list ⇒ allowed."""
    now = now or utcnow()
    reasons: list[str] = []
    # Eligibility (verified, not stale, not expired…) is evaluated NOW; expiry vs. the planned time is checked below.
    paused = is_globally_paused(db) if paused is None else paused
    reasons += [r for r in vsvc.eligibility_reasons(db, voucher, website, now=now, paused=paused) if r != "global_pause"]
    if paused:
        reasons.append("global_pause")
    if stage in ("schedule", "manual_ready", "publish") and campaign.status != "active":
        reasons.append("campaign_inactive")
    if campaign.status in ("cancelled", "ended"):
        reasons.append("campaign_inactive")
    if when and not (campaign.start_at <= when <= campaign.end_at):
        reasons.append("outside_campaign_window")
    if not destination.enabled:
        reasons.append("destination_disabled")
    if destination.permission_status != "allowed":
        reasons.append("destination_not_allowed")
    if not destination.allows_affiliate:
        reasons.append("destination_no_affiliate")
    if destination.paused_reason:
        reasons.append("destination_paused")
    if destination.allowed_brand_slugs and brand.slug not in {b.lower() for b in destination.allowed_brand_slugs}:
        reasons.append("brand_not_allowed_destination")
    if website.allowed_brand_slugs and brand.slug not in website.allowed_brand_slugs:
        reasons.append("brand_not_allowed_website")
    if post is not None and post.voucher_revision != voucher.current_revision:
        reasons.append("voucher_changed")
    if when and voucher.expires_at and when >= voucher.expires_at:
        reasons.append("after_voucher_expiry")
    if when and voucher.starts_at and when < voucher.starts_at:
        reasons.append("before_voucher_start")
    if stage == "schedule" and when and when < now - timedelta(minutes=1):
        reasons.append("past_schedule")
    if post is not None and stage in ("schedule", "manual_ready", "publish"):
        appr = db.get(Approval, post.approval_id) if post.approval_id else None
        if appr is None or appr.decision != "approved":
            reasons.append("not_approved")
        elif appr.content_hash != post.content_hash:
            reasons.append("content_changed")
    if _has_duplicate(db, voucher.offer_key, destination, when or now, exclude_id=post.id if post else None):
        reasons.append("duplicate_offer")
    if stage in ("schedule",) and when and _rate_limited(db, destination, when, exclude_id=post.id if post else None):
        reasons.append("rate_limited")
    return sorted(set(reasons))


def _has_duplicate(db: Session, offer_key: str, destination: Destination, when: datetime, exclude_id: int | None) -> bool:
    window = timedelta(days=max(destination.dedup_window_days, 0))
    q = select(Post).where(Post.destination_id == destination.id, Post.offer_key == offer_key,
                           Post.status.in_(DEDUP_BLOCKING))
    if exclude_id:
        q = q.where(Post.id != exclude_id)
    for other in db.scalars(q).all():
        if other.status in ("PUBLISHED", "MANUAL_REPORTED"):
            t = other.published_at or other.reported_at or other.scheduled_at
            if t is None or abs(t - when) < window:
                return True
        else:
            return True  # not yet published: always blocks (no copies of the same offer queued twice)
    return False


def _rate_limited(db: Session, destination: Destination, when: datetime, exclude_id: int | None) -> bool:
    win = timedelta(minutes=max(destination.window_minutes, 1))
    q = select(Post.id).where(Post.destination_id == destination.id, Post.status.in_(RATE_COUNTED),
                              Post.scheduled_at > when - win, Post.scheduled_at < when + win)
    if exclude_id:
        q = q.where(Post.id != exclude_id)
    return len(db.scalars(q).all()) >= max(destination.max_posts_per_window, 1)


def guard_post(db: Session, post: Post, stage: str, when: datetime | None = None, now: datetime | None = None,
               paused: bool | None = None) -> list[str]:
    c = load_ctx(db, post)
    return guard(db, voucher=c.voucher, website=c.website, destination=c.destination, campaign=c.campaign,
                 brand=c.brand, when=when if when is not None else post.scheduled_at, stage=stage, post=post, now=now,
                 paused=paused)


def _blocked(reasons: list[str], message: str = "Không đủ điều kiện") -> AppError:
    return AppError(409, "guard_failed", message,
                    details=[{"code": r, "message": REASON_LABELS.get(r, r)} for r in reasons])


# ---------------- content ----------------

def _template_body(db: Session, template: Template | None, content_type: str) -> str:
    if template is not None:
        return template.body
    return csvc.DEFAULT_TEMPLATES.get(content_type, csvc.DEFAULT_TEMPLATES["offer"])


def render(db: Session, post: Post, c: Ctx, template: Template | None) -> None:
    base = get_settings().public_base_url or get_settings().app_base_url
    _, link = tracking.make_link(db, post, c.website, c.destination, c.campaign, c.voucher.landing_url, base)
    facts = csvc.ContentFacts.from_voucher(c.voucher, c.brand, link, c.website.domain)
    provider = csvc.get_provider()
    out = provider.generate(facts, _template_body(db, template, post.content_type), c.destination.channel)
    errors = csvc.validate_output(out, facts, c.destination.channel)
    if errors:
        raise invalid("Nội dung không qua validator", code="content_invalid", details=errors)
    post.headline, post.body, post.link_url = out.headline, out.body, link
    post.voucher_revision = c.voucher.current_revision
    _rehash(db, post, c.destination)


def _rehash(db: Session, post: Post, destination: Destination) -> None:
    media = db.get(Media, post.media_id) if post.media_id else None
    post.content_hash = csvc.content_hash(post.body, post.link_url, media.checksum if media else None,
                                          post.voucher_id, post.voucher_revision, destination)


def validate_edited_body(db: Session, post: Post, body: str) -> None:
    c = load_ctx(db, post)
    facts = csvc.ContentFacts.from_voucher(c.voucher, c.brand, post.link_url, c.website.domain)
    out = csvc.ContentOutput(headline=post.headline, body=body, cta="", disclosure=csvc.DISCLOSURE)
    errors = csvc.validate_output(out, facts, c.destination.channel)
    if errors:
        raise invalid("Nội dung không qua validator", code="content_invalid", details=errors)


# ---------------- commands ----------------

def create_post(db: Session, *, campaign: Campaign, voucher: Voucher, destination: Destination, website: Website,
                template: Template | None, actor_id: int | None, scheduled_at: datetime | None = None,
                content_type: str = "offer", idempotency_key: str | None = None) -> Post:
    brand = db.get(Brand, voucher.brand_id)
    destination = lock_destination(db, destination.id)
    if template is not None:
        if not template.active:
            raise invalid("Template không còn active")
        if template.channel and template.channel != destination.channel:
            raise invalid("Template không dành cho kênh này", code="template_channel")
    reasons = guard(db, voucher=voucher, website=website, destination=destination, campaign=campaign, brand=brand,
                    when=scheduled_at, stage="create")
    if reasons:
        raise _blocked(reasons, "Không thể tạo bài cho kết hợp voucher/kênh này")
    post = Post(campaign_id=campaign.id, voucher_id=voucher.id, voucher_revision=voucher.current_revision,
                offer_key=voucher.offer_key, destination_id=destination.id, website_id=website.id,
                template_id=template.id if template else None, content_type=content_type, scheduled_at=scheduled_at,
                body="", link_url="", content_hash="", status="DRAFT",
                idempotency_key=idempotency_key or f"post:{uuid.uuid4().hex}", created_by=actor_id)
    db.add(post)
    db.flush()
    render(db, post, Ctx(post, voucher, website, destination, campaign, brand), template)
    audit.record(db, actor_id=actor_id, action="post.create", object_type="post", object_id=post.id,
                 changes={"voucher_id": voucher.id, "destination_id": destination.id, "website_id": website.id,
                          "offer_key": voucher.offer_key})
    return post


def _record_approval(db: Session, post: Post, decision: str, actor_id: int | None, reason: str | None) -> Approval:
    a = Approval(post_id=post.id, content_hash=post.content_hash, decision=decision, reviewer_id=actor_id, reason=reason)
    db.add(a)
    db.flush()
    return a


def _to_draft(db: Session, post: Post, actor_id: int | None, reason: str) -> None:
    if post.status in ("APPROVED", "SCHEDULED", "MANUAL_READY") and post.approval_id:
        _record_approval(db, post, "revoked", actor_id, reason)
    prev = post.status
    post.status = "DRAFT"
    post.approval_id = None
    audit.record(db, actor_id=actor_id, action="post.back_to_draft", object_type="post", object_id=post.id,
                 changes={"status": {"from": prev, "to": "DRAFT"}}, reason=reason)


def edit_post(db: Session, post: Post, actor_id: int, *, body: str | None = None, headline: str | None = None,
              media_id: int | None | bool = False, scheduled_at: datetime | None | bool = False) -> Post:
    """Edits to body/media/link always invalidate approval and return the post to DRAFT (spec M08)."""
    if post.status not in EDITABLE:
        raise conflict(f"Không sửa được bài ở trạng thái {post.status}", code="invalid_state")
    c = load_ctx(db, post)
    changed = False
    if body is not None and body != post.body:
        validate_edited_body(db, post, body)
        post.body = body
        changed = True
    if headline is not None and headline != post.headline:
        post.headline = headline[:255]
    if media_id is not False and media_id != post.media_id:
        if media_id is not None:
            m = db.get(Media, media_id)
            if m is None or m.voucher_id != post.voucher_id:
                raise invalid("Media không thuộc voucher của bài", code="invalid_media")
        post.media_id = media_id  # type: ignore[assignment]
        changed = True
    if scheduled_at is not False and post.status in ("DRAFT", "REJECTED"):
        post.scheduled_at = scheduled_at  # type: ignore[assignment]
    if changed:
        _rehash(db, post, c.destination)
        if post.status != "DRAFT":
            _to_draft(db, post, actor_id, "content_edited")
        audit.record(db, actor_id=actor_id, action="post.edit", object_type="post", object_id=post.id,
                     changes={"content_hash": post.content_hash})
    return post


def regenerate(db: Session, post: Post, actor_id: int) -> Post:
    if post.status not in EDITABLE:
        raise conflict(f"Không tạo lại được bài ở trạng thái {post.status}", code="invalid_state")
    c = load_ctx(db, post)
    reasons = [r for r in guard_post(db, post, "create") if r not in ("voucher_changed", "duplicate_offer")]
    if reasons:
        raise _blocked(reasons)
    template = db.get(Template, post.template_id) if post.template_id else None
    old = post.content_hash
    render(db, post, c, template)
    if post.media_id:
        m = db.get(Media, post.media_id)
        if m and m.voucher_revision != c.voucher.current_revision:
            post.media_id = None  # stale banner (old voucher facts) is dropped
            _rehash(db, post, c.destination)
    if post.content_hash != old and post.status != "DRAFT":
        _to_draft(db, post, actor_id, "regenerated")
    post.last_error = None
    return post


def submit(db: Session, post: Post, actor_id: int) -> Post:
    if post.status != "DRAFT":
        raise conflict("Chỉ gửi duyệt bài ở trạng thái DRAFT", code="invalid_state")
    reasons = [r for r in guard_post(db, post, "submit") if r != "duplicate_offer"]
    if reasons:
        raise _blocked(reasons)
    post.status = "IN_REVIEW"
    audit.record(db, actor_id=actor_id, action="post.submit", object_type="post", object_id=post.id)
    return post


def approve(db: Session, post: Post, actor_id: int, reason: str | None = None) -> Post:
    if post.status != "IN_REVIEW":
        raise conflict("Chỉ duyệt bài đang IN_REVIEW", code="invalid_state")
    if post.created_by == actor_id and not get_settings().allow_self_approval:
        raise forbidden("Không được tự duyệt bài do mình tạo (ALLOW_SELF_APPROVAL=false)")
    reasons = [r for r in guard_post(db, post, "approve") if r != "duplicate_offer"]
    if reasons:
        raise _blocked(reasons)
    a = _record_approval(db, post, "approved", actor_id, reason)
    post.approval_id = a.id
    post.status = "APPROVED"
    audit.record(db, actor_id=actor_id, action="post.approve", object_type="post", object_id=post.id,
                 changes={"content_hash": post.content_hash, "approval_id": a.id}, reason=reason)
    return post


def reject(db: Session, post: Post, actor_id: int, reason: str) -> Post:
    if post.status not in ("IN_REVIEW", "APPROVED"):
        raise conflict("Chỉ từ chối bài IN_REVIEW/APPROVED", code="invalid_state")
    _record_approval(db, post, "rejected", actor_id, reason)
    post.status, post.approval_id = "REJECTED", None
    audit.record(db, actor_id=actor_id, action="post.reject", object_type="post", object_id=post.id, reason=reason)
    return post


def revoke_approval(db: Session, post: Post, actor_id: int, reason: str) -> Post:
    if post.status not in ("APPROVED", "SCHEDULED", "MANUAL_READY"):
        raise conflict("Bài không ở trạng thái đã duyệt", code="invalid_state")
    _to_draft(db, post, actor_id, f"approval_revoked: {reason}")
    return post


def schedule(db: Session, post: Post, actor_id: int, when: datetime | None, now: datetime | None = None) -> Post:
    if post.status not in ("APPROVED", "SCHEDULED"):
        raise conflict("Chỉ lên lịch bài đã duyệt", code="invalid_state")
    when = when or post.scheduled_at
    if when is None:
        raise invalid("Cần scheduled_at", code="scheduled_at_required")
    lock_destination(db, post.destination_id)
    reasons = guard_post(db, post, "schedule", when=when, now=now)
    if reasons:
        raise _blocked(reasons, "Không thể lên lịch")
    prev = post.scheduled_at
    post.scheduled_at, post.status = when, "SCHEDULED"
    audit.record(db, actor_id=actor_id, action="post.schedule", object_type="post", object_id=post.id,
                 changes={"scheduled_at": {"from": prev, "to": when}})
    return post


def cancel(db: Session, post: Post, actor_id: int | None, reason: str) -> Post:
    if post.status in FINAL_POST_STATUSES or post.status in ("PUBLISHING", "UNKNOWN"):
        raise conflict(f"Không hủy được bài ở trạng thái {post.status}"
                       + (" — bài đã đăng phải gỡ thủ công trên nền tảng" if post.status in ("PUBLISHED", "MANUAL_REPORTED") else ""),
                       code="invalid_state")
    prev = post.status
    post.status, post.last_error = "CANCELLED", reason[:1000]
    audit.record(db, actor_id=actor_id, action="post.cancel", object_type="post", object_id=post.id,
                 changes={"status": {"from": prev, "to": "CANCELLED"}}, reason=reason)
    return post


_PERMALINK = re.compile(r"^/groups/([^/]+)/(?:posts|permalink)/[^/]+/?$")
_PAGE_PERMALINK = re.compile(r"^/([^/]+)/(?:posts|videos|photos)/[^/]+/?$")
_TG_PERMALINK = re.compile(r"^/([A-Za-z0-9_]+)/(\d+)/?$")
FB_HOSTS = ("www.facebook.com", "facebook.com", "m.facebook.com")


def valid_permalink(dest: Destination, url: str) -> bool:
    p = urlsplit(url)
    if p.scheme != "https":
        return False
    host = p.hostname or ""
    if dest.channel == "facebook_group":
        m = _PERMALINK.match(p.path or "")
        return host in FB_HOSTS and bool(m) and m.group(1) == dest.external_id
    if dest.channel == "facebook_page":
        m = _PAGE_PERMALINK.match(p.path or "")
        return host in FB_HOSTS and ((bool(m) and m.group(1) == dest.external_id) or p.path == "/permalink.php")
    if dest.channel == "telegram_channel":
        m = _TG_PERMALINK.match(p.path or "")
        return host == "t.me" and bool(m) and m.group(1) == dest.external_id
    return False


def manual_confirm(db: Session, post: Post, actor_id: int, outcome: str, permalink: str | None,
                   note: str | None) -> Post:
    """Operator records what happened after posting by hand. Never auto-confirms (spec §10.1)."""
    if post.status not in ("MANUAL_READY", "MANUAL_REPORTED"):
        raise conflict("Bài chưa đến lượt đăng thủ công", code="invalid_state")
    if post.status == "MANUAL_REPORTED" and post.manual_outcome != "pending_admin":
        raise conflict("Bài đã được ghi nhận kết quả", code="invalid_state")
    dest = db.get(Destination, post.destination_id)
    if outcome not in ("posted", "pending_admin", "failed"):
        raise invalid("outcome không hợp lệ")
    if outcome in ("posted", "pending_admin"):
        if not permalink:
            raise invalid("Cần permalink bài đăng", code="permalink_required")
        if not valid_permalink(dest, permalink):
            raise invalid("Permalink không khớp kênh (nhóm: https://www.facebook.com/groups/<id>/posts/<id>; "
                          "Page: https://www.facebook.com/<page>/posts/<id>; Telegram: https://t.me/<channel>/<id>)",
                          code="invalid_permalink")
    now = utcnow()
    post.status = "MANUAL_REPORTED"
    post.manual_outcome = outcome
    post.permalink = permalink
    post.evidence_level = "self_reported"
    post.reported_by, post.reported_at = actor_id, now
    if outcome == "posted":
        post.published_at = now
    if outcome == "failed":
        post.last_error = (note or "Operator báo đăng thất bại")[:1000]
    audit.record(db, actor_id=actor_id, action="post.manual_confirm", object_type="post", object_id=post.id,
                 changes={"outcome": outcome, "permalink": permalink, "evidence": "self_reported"}, reason=note)
    return post


def verify_evidence(db: Session, post: Post, actor_id: int, note: str) -> Post:
    if post.status != "MANUAL_REPORTED" or post.manual_outcome != "posted":
        raise conflict("Chỉ xác minh bài đã báo đăng thành công", code="invalid_state")
    if post.reported_by == actor_id:
        raise forbidden("Người báo cáo không tự xác minh bằng chứng")
    post.evidence_level = "verified"
    audit.record(db, actor_id=actor_id, action="post.evidence_verified", object_type="post", object_id=post.id, reason=note)
    return post


# ---------------- hooks & periodic ----------------

def invalidate_posts_for_voucher(db: Session, voucher_id: int, actor_id: int | None, reason: str) -> int:
    n = 0
    for p in db.scalars(select(Post).where(Post.voucher_id == voucher_id, Post.status.in_(INVALIDATE_ON_CHANGE))).all():
        _to_draft(db, p, actor_id, reason)
        p.last_error = "Voucher đã thay đổi — tạo lại nội dung và duyệt lại"
        n += 1
    for p in db.scalars(select(Post).where(Post.voucher_id == voucher_id, Post.status == "DRAFT")).all():
        p.last_error = "Voucher đã thay đổi — tạo lại nội dung"
    return n


def cancel_pending_posts(db: Session, actor_id: int | None, reason: str, *, voucher_id: int | None = None,
                         destination_id: int | None = None) -> int:
    q = select(Post).where(Post.status.in_(PENDING))
    if voucher_id is not None:
        q = q.where(Post.voucher_id == voucher_id)
    if destination_id is not None:
        q = q.where(Post.destination_id == destination_id)
    n = 0
    for p in db.scalars(q).all():
        cancel(db, p, actor_id, reason)
        n += 1
    return n


def process_due(db: Session, now: datetime | None = None) -> dict:
    """Beat task. Due SCHEDULED posts: manual groups → MANUAL_READY; Page/Telegram → claim + enqueue publish job
    (or MANUAL_READY when PUBLISH_MODE=off). Overdue beyond grace or voucher expired → EXPIRED (never post late)."""
    from app.services.publisher import claim_for_publish

    now = now or utcnow()
    grace = timedelta(minutes=get_settings().manual_grace_minutes)
    mode = get_settings().publish_mode
    stats = {"manual_ready": 0, "expired": 0, "blocked": 0, "enqueued": 0}
    due = db.scalars(select(Post).where(Post.status.in_(("SCHEDULED", "MANUAL_READY")), Post.scheduled_at <= now)
                     .order_by(Post.scheduled_at)).all()
    for p in due:
        dest = db.get(Destination, p.destination_id)
        v = db.get(Voucher, p.voucher_id)
        voucher_expired = bool(v.expires_at and v.expires_at <= now)
        if voucher_expired or p.scheduled_at < now - grace:
            prev = p.status
            p.status = "EXPIRED"
            p.last_error = "Voucher hết hạn" if voucher_expired else "Quá hạn đăng, không đăng bù"
            audit.record(db, actor_id=None, action="post.expired", object_type="post", object_id=p.id,
                         changes={"status": {"from": prev, "to": "EXPIRED"}})
            stats["expired"] += 1
            continue
        if p.status != "SCHEDULED":
            continue
        stage = "manual_ready" if (dest.is_manual or mode == "off") else "publish"
        reasons = [r for r in guard_post(db, p, stage, now=now) if r != "duplicate_offer"]
        if reasons:
            p.last_error = "Bị chặn: " + ", ".join(reasons)
            stats["blocked"] += 1
            continue
        if stage == "manual_ready":
            p.status, p.last_error = "MANUAL_READY", None
            stats["manual_ready"] += 1
        elif claim_for_publish(db, p, now):
            stats["enqueued"] += 1
    return stats


def manual_queue(db: Session, now: datetime | None = None) -> list[tuple[Post, list[str]]]:
    """Group Assistant list: MANUAL_READY posts with a fresh guard check (blocked ones are not copyable)."""
    now = now or utcnow()
    rows = db.scalars(select(Post).where(Post.status == "MANUAL_READY").order_by(Post.scheduled_at)).all()
    out = []
    for p in rows:
        reasons = [r for r in guard_post(db, p, "manual_ready", now=now) if r != "duplicate_offer"]
        out.append((p, reasons))
    return out


def search_filter(stmt, q: str | None):
    if q:
        stmt = stmt.where(or_(Post.body.contains(q), Post.headline.contains(q)))
    return stmt
