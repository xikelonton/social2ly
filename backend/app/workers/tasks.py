from __future__ import annotations

import logging

from app.core.context import configure_logging
from app.core.db import SessionLocal, get_engine
from app.services import affiliate, jobs, publisher, sync  # noqa: F401  (registers job handlers)
from app.services.vouchers import expire_due
from app.workers.celery_app import celery

log = logging.getLogger("app.worker")
configure_logging()


def _sessions():
    get_engine()
    return SessionLocal


@celery.task(name="hub.run_job")
def run_job(job_id: int) -> str:
    # Payload carries only the job id; everything else is loaded from the DB (source of truth).
    return jobs.run_job(_sessions(), int(job_id))


@celery.task(name="hub.dispatch_outbox")
def dispatch_outbox() -> int:
    db = _sessions()()
    try:
        return jobs.dispatch_pending(db, lambda jid: run_job.delay(jid))
    finally:
        db.close()


@celery.task(name="hub.expire_vouchers")
def expire_vouchers() -> int:
    db = _sessions()()
    try:
        n = expire_due(db)
        db.commit()
        if n:
            log.info("expired %s vouchers", n)
        return n
    finally:
        db.close()


@celery.task(name="hub.process_due_posts")
def process_due_posts() -> dict:
    from app.services.posts import process_due

    db = _sessions()()
    try:
        stats = process_due(db)
        db.commit()
        return stats
    finally:
        db.close()


@celery.task(name="hub.notification_checks")
def notification_checks() -> dict:
    from app.services.notifications import periodic_checks

    db = _sessions()()
    try:
        stats = periodic_checks(db)
        db.commit()
        return stats
    finally:
        db.close()


@celery.task(name="hub.purge_clicks")
def purge_clicks() -> int:
    from app.core.db import utcnow
    from app.services.analytics import purge_clicks as _purge

    db = _sessions()()
    try:
        n = _purge(db, utcnow())
        db.commit()
        return n
    finally:
        db.close()
