from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import JSON, Boolean, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base, UTCDateTime, utcnow
from app.models.mixins import BigId, IdMixin, TimestampMixin, VersionMixin

VOUCHER_STATUSES = ("unverified", "pending_review", "verified", "expired", "revoked")


class Brand(IdMixin, TimestampMixin, VersionMixin, Base):
    __tablename__ = "brands"

    slug: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    assets_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    default_commission_amount: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="VND")


class Voucher(IdMixin, TimestampMixin, VersionMixin, Base):
    __tablename__ = "vouchers"
    __table_args__ = (
        # MariaDB/SQLite allow multiple NULLs → uniqueness only applies when external_id is set.
        UniqueConstraint("website_id", "external_id", name="uq_vouchers_website_external"),
        Index("ix_vouchers_status_expires", "status", "expires_at"),
        Index("ix_vouchers_offer_key", "offer_key"),
        Index("ix_vouchers_website", "website_id"),
    )

    website_id: Mapped[int] = mapped_column(ForeignKey("websites.id"), nullable=False)
    brand_id: Mapped[int] = mapped_column(ForeignKey("brands.id"), nullable=False)
    external_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    offer_key: Mapped[str] = mapped_column(String(128), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    conditions: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    landing_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    affiliate_url: Mapped[str | None] = mapped_column(String(1500), nullable=True)
    source_provider: Mapped[str | None] = mapped_column(String(32), nullable=True)
    starts_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="unverified")
    verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    verified_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    evidence_ref: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    source_checked_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    revoked_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    commission_amount: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="VND")
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="manual")  # manual|csv|sync
    is_demo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    current_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)

    revisions: Mapped[list[VoucherRevision]] = relationship(
        back_populates="voucher", order_by="VoucherRevision.revision", lazy="noload"
    )


class VoucherRevision(Base):
    __tablename__ = "voucher_revisions"
    __table_args__ = (UniqueConstraint("voucher_id", "revision", name="uq_voucher_revision"),)

    id: Mapped[int] = mapped_column(BigId, primary_key=True, autoincrement=True)
    voucher_id: Mapped[int] = mapped_column(ForeignKey("vouchers.id", ondelete="CASCADE"), nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    reason: Mapped[str] = mapped_column(String(64), nullable=False, default="edit")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, nullable=False)

    voucher: Mapped[Voucher] = relationship(back_populates="revisions")
