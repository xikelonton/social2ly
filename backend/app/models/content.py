"""M2: destinations, templates, campaigns, media, posts, approvals, tracking."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import JSON, Boolean, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, UTCDateTime, utcnow
from app.models.mixins import BigId, IdMixin, TimestampMixin, VersionMixin

CHANNELS = ("facebook_group", "facebook_page", "telegram_channel")
PERMISSION_STATUSES = ("unverified", "allowed", "denied", "revoked")
CAMPAIGN_STATUSES = ("draft", "active", "paused", "ended", "cancelled")
POST_STATUSES = (
    "DRAFT", "IN_REVIEW", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "MANUAL_READY", "MANUAL_REPORTED",
    "REJECTED", "CANCELLED", "EXPIRED", "FAILED", "UNKNOWN",
)
# Statuses that count as "occupying" a destination slot for dedup/rate limits.
ACTIVE_POST_STATUSES = ("IN_REVIEW", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "MANUAL_READY",
                        "MANUAL_REPORTED", "UNKNOWN")
FINAL_POST_STATUSES = ("PUBLISHED", "MANUAL_REPORTED", "REJECTED", "CANCELLED", "EXPIRED", "FAILED")


class Destination(IdMixin, TimestampMixin, VersionMixin, Base):
    __tablename__ = "destinations"
    __table_args__ = (UniqueConstraint("channel", "external_id", name="uq_destinations_channel_external"),)

    channel: Mapped[str] = mapped_column(String(32), nullable=False)
    external_id: Mapped[str] = mapped_column(String(128), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    url: Mapped[str] = mapped_column(String(500), nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Ho_Chi_Minh")
    permission_status: Mapped[str] = mapped_column(String(16), nullable=False, default="unverified")
    allows_affiliate: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    rules_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    evidence_ref: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    checked_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    checked_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    revoked_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    max_posts_per_window: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    window_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=1440)
    dedup_window_days: Mapped[int] = mapped_column(Integer, nullable=False, default=7)
    use_redirect: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    allowed_brand_slugs: Mapped[list] = mapped_column(JSON, nullable=False, default=list)  # empty = all
    secret_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Provider token encrypted with ENCRYPTION_KEY (Fernet). Write-only via API, never returned or logged.
    encrypted_credential: Mapped[str | None] = mapped_column(Text, nullable=True)
    credential_set_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    credential_expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    paused_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")

    @property
    def has_credential(self) -> bool:
        return bool(self.encrypted_credential or self.secret_ref)

    @property
    def is_manual(self) -> bool:
        return self.channel == "facebook_group"

    @property
    def utm_source(self) -> str:
        return "telegram" if self.channel == "telegram_channel" else "facebook"


class Template(IdMixin, TimestampMixin, VersionMixin, Base):
    __tablename__ = "templates"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    channel: Mapped[str | None] = mapped_column(String(32), nullable=True)  # null = any channel
    brand_id: Mapped[int | None] = mapped_column(ForeignKey("brands.id"), nullable=True)
    content_type: Mapped[str] = mapped_column(String(32), nullable=False, default="offer")
    body: Mapped[str] = mapped_column(Text, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class Campaign(IdMixin, TimestampMixin, VersionMixin, Base):
    __tablename__ = "campaigns"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    brand_id: Mapped[int | None] = mapped_column(ForeignKey("brands.id"), nullable=True)
    start_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    end_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="draft")
    allocation_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)  # {website_id: weight}
    audience: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    cost_budget: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="VND")
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")


class Media(IdMixin, TimestampMixin, Base):
    __tablename__ = "media"

    object_key: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    mime: Mapped[str] = mapped_column(String(64), nullable=False)
    checksum: Mapped[str] = mapped_column(String(64), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rights_source: Mapped[str] = mapped_column(String(500), nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    alt_text: Mapped[str] = mapped_column(String(1000), nullable=False, default="")
    voucher_id: Mapped[int | None] = mapped_column(ForeignKey("vouchers.id"), nullable=True)
    voucher_revision: Mapped[int | None] = mapped_column(Integer, nullable=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False, default="banner")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class Post(IdMixin, TimestampMixin, VersionMixin, Base):
    __tablename__ = "posts"
    __table_args__ = (
        Index("ix_posts_status_scheduled", "status", "scheduled_at"),
        Index("ix_posts_destination_scheduled", "destination_id", "scheduled_at"),
        Index("ix_posts_offer_destination", "offer_key", "destination_id"),
        Index("ix_posts_voucher", "voucher_id"),
        Index("ix_posts_scheduled", "scheduled_at"),  # calendar range scans
    )

    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id"), nullable=False)
    voucher_id: Mapped[int] = mapped_column(ForeignKey("vouchers.id"), nullable=False)
    voucher_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    offer_key: Mapped[str] = mapped_column(String(128), nullable=False)
    destination_id: Mapped[int] = mapped_column(ForeignKey("destinations.id"), nullable=False)
    website_id: Mapped[int] = mapped_column(ForeignKey("websites.id"), nullable=False)
    template_id: Mapped[int | None] = mapped_column(ForeignKey("templates.id"), nullable=True)
    content_type: Mapped[str] = mapped_column(String(32), nullable=False, default="offer")
    scheduled_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    headline: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    body: Mapped[str] = mapped_column(Text, nullable=False)
    link_url: Mapped[str] = mapped_column(String(1500), nullable=False)
    media_id: Mapped[int | None] = mapped_column(ForeignKey("media.id"), nullable=True)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="DRAFT")
    approval_id: Mapped[int | None] = mapped_column(BigId, nullable=True)
    external_post_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    permalink: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    manual_outcome: Mapped[str | None] = mapped_column(String(32), nullable=True)  # posted|pending_admin|failed
    evidence_level: Mapped[str | None] = mapped_column(String(16), nullable=True)  # self_reported|verified
    reported_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    reported_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    last_error: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class Approval(Base):
    __tablename__ = "approvals"
    __table_args__ = (Index("ix_approvals_post", "post_id"),)

    id: Mapped[int] = mapped_column(BigId, primary_key=True, autoincrement=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("posts.id", ondelete="CASCADE"), nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    decision: Mapped[str] = mapped_column(String(16), nullable=False)  # approved|rejected|revoked
    reviewer_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    decided_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)


class TrackingLink(IdMixin, TimestampMixin, Base):
    __tablename__ = "tracking_links"

    opaque_slug: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    post_id: Mapped[int] = mapped_column(ForeignKey("posts.id", ondelete="CASCADE"), unique=True, nullable=False)
    validated_target: Mapped[str] = mapped_column(String(1500), nullable=False)
    utm_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    affiliate_subid: Mapped[str | None] = mapped_column(String(64), nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class ClickEvent(Base):
    __tablename__ = "click_events"
    __table_args__ = (Index("ix_clicks_link_time", "tracking_link_id", "occurred_at"),)

    id: Mapped[int] = mapped_column(BigId, primary_key=True, autoincrement=True)
    tracking_link_id: Mapped[int] = mapped_column(ForeignKey("tracking_links.id", ondelete="CASCADE"), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    event_key: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    bot_flag: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    coarse_device: Mapped[str] = mapped_column(String(16), nullable=False, default="unknown")


class PublishAttempt(Base):
    __tablename__ = "publish_attempts"
    __table_args__ = (UniqueConstraint("post_id", "attempt_no", name="uq_publish_attempt"),)

    id: Mapped[int] = mapped_column(BigId, primary_key=True, autoincrement=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("posts.id", ondelete="CASCADE"), nullable=False)
    attempt_no: Mapped[int] = mapped_column(Integer, nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    outcome: Mapped[str] = mapped_column(String(20), nullable=False, default="started")
    provider_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    sanitized_error: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    retry_after_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    started_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (UniqueConstraint("dedup_key", name="uq_notifications_dedup"), Index("ix_notifications_ack", "acknowledged_at"))

    id: Mapped[int] = mapped_column(BigId, primary_key=True, autoincrement=True)
    kind: Mapped[str] = mapped_column(String(48), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default="info")  # info|warning|critical
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    object_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    object_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    dedup_key: Mapped[str] = mapped_column(String(160), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
    acknowledged_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    acknowledged_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
