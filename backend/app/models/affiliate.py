"""M4: affiliate orders (reconciled from AccessTrade API, CSV or signed webhooks)."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import JSON, ForeignKey, Index, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, UTCDateTime, utcnow
from app.models.mixins import BigId, IdMixin, TimestampMixin

ORDER_STATUSES = ("pending", "approved", "rejected", "reversed")


class AffiliateOrder(IdMixin, TimestampMixin, Base):
    __tablename__ = "affiliate_orders"
    __table_args__ = (
        UniqueConstraint("provider", "external_order_id", name="uq_affiliate_provider_order"),
        Index("ix_affiliate_subid_status", "subid", "status"),
        Index("ix_affiliate_post", "post_id"),
        Index("ix_affiliate_occurred", "occurred_at"),
    )

    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    external_order_id: Mapped[str] = mapped_column(String(128), nullable=False)
    subid: Mapped[str | None] = mapped_column(String(128), nullable=True)  # utm_content / sub id (post id), no PII
    post_id: Mapped[int | None] = mapped_column(ForeignKey("posts.id", ondelete="SET NULL"), nullable=True)
    website_id: Mapped[int | None] = mapped_column(ForeignKey("websites.id"), nullable=True)
    merchant: Mapped[str | None] = mapped_column(String(128), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    commission: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=Decimal("0"))
    order_value: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="VND")
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    provider_updated_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    source: Mapped[str] = mapped_column(String(16), nullable=False)  # api|csv|webhook
    is_demo: Mapped[bool] = mapped_column(default=False, nullable=False)


class AffiliateOrderEvent(Base):
    """Append-only history of status/commission changes (reconciliation trail, reversal handling)."""

    __tablename__ = "affiliate_order_events"
    __table_args__ = (Index("ix_affiliate_events_order", "order_id"), UniqueConstraint("event_key", name="uq_affiliate_event_key"))

    id: Mapped[int] = mapped_column(BigId, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("affiliate_orders.id", ondelete="CASCADE"), nullable=False)
    event_key: Mapped[str] = mapped_column(String(160), nullable=False)
    from_status: Mapped[str | None] = mapped_column(String(16), nullable=True)
    to_status: Mapped[str] = mapped_column(String(16), nullable=False)
    commission: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    payload_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    recorded_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)
