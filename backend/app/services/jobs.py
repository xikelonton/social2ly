"""Jobs + transactional outbox. Workers receive only a job id (never tokens) (spec §3)."""
from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from app.core.db import utcnow
from app.models import Job, OutboxEvent

log = logging.getLogger("app.jobs")
MAX_DISPATCH_ATTEMPTS = 10


def enqueue_job(db: Session, job_type: str, payload: dict, actor_id: int | None) -> Job:
    """Create job + outbox event in the caller's transaction (commit makes both visible atomically)."""
    job = Job(type=job_type, status="queued", payload_json=payload, created_by=actor_id)
    db.add(job)
    db.flush()
    db.add(OutboxEvent(event_type="job.run", event_key=f"job:{job.id}", aggregate_id=str(job.id),
                       payload_json={"job_id": job.id}))
    return job


def dispatch_pending(db: Session, send: Callable[[int], None], now: datetime | None = None, limit: int = 50) -> int:
    """Publish pending outbox events to the queue. Safe to run concurrently (SKIP LOCKED on MariaDB)."""
    now = now or utcnow()
    rows = db.scalars(
        select(OutboxEvent)
        .where(OutboxEvent.state == "pending", OutboxEvent.next_attempt_at <= now)
        .order_by(OutboxEvent.id)
        .limit(limit)
        .with_for_update(skip_locked=True)
    ).all()
    sent = 0
    for ev in rows:
        try:
            send(int(ev.payload_json["job_id"]))
            ev.state = "dispatched"
            sent += 1
        except Exception as e:  # broker down etc.
            ev.attempts += 1
            ev.last_error = type(e).__name__[:500]
            if ev.attempts >= MAX_DISPATCH_ATTEMPTS:
                ev.state = "failed"
            else:
                ev.next_attempt_at = now + timedelta(seconds=min(2 ** ev.attempts, 300))
    db.commit()
    return sent


def claim_job(db: Session, job_id: int) -> bool:
    """Atomic claim: only one worker can move queued → running."""
    res = db.execute(
        update(Job).where(Job.id == job_id, Job.status == "queued")
        .values(status="running", started_at=utcnow(), attempts=Job.attempts + 1)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return (res.rowcount or 0) == 1


def finish_job(db: Session, job_id: int, ok: bool, result: dict | None = None, error: str | None = None) -> None:
    job = db.get(Job, job_id)
    if job is None:
        return
    job.status = "succeeded" if ok else "failed"
    job.result_json = result
    job.error = (error or None) and error[:1000]
    job.finished_at = utcnow()
    db.commit()


HANDLERS: dict[str, Callable[[Session, Job], dict]] = {}


def handler(job_type: str):
    def deco(fn):
        HANDLERS[job_type] = fn
        return fn

    return deco


def run_job(session_factory: sessionmaker, job_id: int) -> str:
    db = session_factory()
    try:
        if not claim_job(db, job_id):
            log.info("job already claimed or missing", extra={"job_id": job_id})
            return "skipped"
        job = db.get(Job, job_id)
        fn = HANDLERS.get(job.type)
        if fn is None:
            finish_job(db, job_id, False, error=f"Unknown job type {job.type}")
            return "failed"
        try:
            result = fn(db, job)
        except Exception as e:
            db.rollback()
            log.exception("job failed", extra={"job_id": job_id})
            finish_job(db, job_id, False, error=f"{type(e).__name__}: {str(e)[:300]}")
            return "failed"
        ok = result.pop("_ok", True)
        finish_job(db, job_id, ok, result=result, error=result.get("error"))
        return "succeeded" if ok else "failed"
    finally:
        db.close()
