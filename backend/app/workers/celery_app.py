"""Celery app. Exactly one `beat` container runs the schedule (spec §3)."""
from __future__ import annotations

from celery import Celery

from app.core.config import get_settings

_s = get_settings()
celery = Celery("hub", broker=_s.redis_url or "memory://", backend=None, include=["app.workers.tasks"])
celery.conf.update(
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    task_default_queue="hub",
    timezone="UTC",
    enable_utc=True,
    task_ignore_result=True,
    broker_connection_retry_on_startup=True,
    beat_schedule={
        "dispatch-outbox": {"task": "hub.dispatch_outbox", "schedule": 15.0},
        "expire-vouchers": {"task": "hub.expire_vouchers", "schedule": 300.0},
        "process-due-posts": {"task": "hub.process_due_posts", "schedule": 60.0},
        "notification-checks": {"task": "hub.notification_checks", "schedule": 600.0},
        "purge-clicks": {"task": "hub.purge_clicks", "schedule": 86400.0},
    },
)
