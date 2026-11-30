"""In-app notifications (spec M18): due manual posts, failures/unknown outcomes, expiring vouchers/tokens.
Deduplicated by key so periodic checks do not spam."""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.db import utcnow
from app.models import Destination, Notification, Post, Voucher


def notify(db: Session, *, kind: str, title: str, body: str = "", severity: str = "info", object_type: str | None = None,
           object_id=None, dedup_key: str | None = None) -> Notification | None:
    key = (dedup_key or f"{kind}:{object_type}:{object_id}")[:160]
    if db.scalar(select(Notification.id).where(Notification.dedup_key == key)):
        return None
    n = Notification(kind=kind, title=title[:255], body=body[:4000], severity=severity, object_type=object_type,
                     object_id=None if object_id is None else str(object_id), dedup_key=key)
    try:
        with db.begin_nested():
            db.add(n)
    except IntegrityError:
        return None
    return n


def periodic_checks(db: Session, now: datetime | None = None) -> dict:
    now = now or utcnow()
    day = now.strftime("%Y-%m-%d")
    stats = {"expiring_vouchers": 0, "expiring_tokens": 0, "manual_due": 0}
    for v in db.scalars(select(Voucher).where(Voucher.status == "verified", Voucher.expires_at > now,
                                              Voucher.expires_at <= now + timedelta(hours=24))).all():
        if notify(db, kind="voucher_expiring", severity="warning", title=f"Voucher sắp hết hạn: {v.title}",
                  body=f"Hết hạn lúc {v.expires_at.isoformat()}", object_type="voucher", object_id=v.id):
            stats["expiring_vouchers"] += 1
    for d in db.scalars(select(Destination).where(Destination.credential_expires_at.is_not(None),
                                                  Destination.credential_expires_at <= now + timedelta(days=7))).all():
        if notify(db, kind="token_expiring", severity="warning", title=f"Token kênh sắp hết hạn: {d.name}",
                  body=f"Hết hạn {d.credential_expires_at.isoformat()}", object_type="destination", object_id=d.id,
                  dedup_key=f"token_expiring:{d.id}:{d.credential_expires_at.date()}"):
            stats["expiring_tokens"] += 1
    due = db.scalar(select(func.count(Post.id)).where(Post.status == "MANUAL_READY")) or 0
    if due and notify(db, kind="manual_due", title=f"{due} bài đang chờ đăng thủ công", object_type="queue",
                      dedup_key=f"manual_due:{now.strftime('%Y-%m-%dT%H')}"):
        stats["manual_due"] = due
    _ = day
    return stats
