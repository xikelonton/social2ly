"""SQLAlchemy models. Import everything so Alembic/metadata sees all tables."""
from app.core.db import Base
from app.models.affiliate import AffiliateOrder, AffiliateOrderEvent
from app.models.content import (
    Approval,
    Campaign,
    ClickEvent,
    Destination,
    Media,
    Notification,
    Post,
    PublishAttempt,
    Template,
    TrackingLink,
)
from app.models.ops import AuditLog, IdempotencyKey, Job, OutboxEvent, SystemSetting
from app.models.user import RefreshToken, User, UserRole
from app.models.voucher import Brand, Voucher, VoucherRevision
from app.models.website import Website

__all__ = [
    "Base", "User", "UserRole", "RefreshToken", "Website", "Brand", "Voucher", "VoucherRevision",
    "AuditLog", "Job", "OutboxEvent", "IdempotencyKey", "SystemSetting",
    "Destination", "Template", "Campaign", "Media", "Post", "Approval", "TrackingLink", "ClickEvent",
    "PublishAttempt", "Notification", "AffiliateOrder", "AffiliateOrderEvent",
    "PublishAttempt", "Notification",
]
