from __future__ import annotations

from datetime import datetime

from sqlalchemy import JSON, Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, UTCDateTime
from app.models.mixins import IdMixin, TimestampMixin, VersionMixin

ADAPTER_TYPES = ("manual", "csv", "json_api", "accesstrade", "mock")
SYNC_ADAPTERS = ("json_api", "accesstrade", "mock")


class Website(IdMixin, TimestampMixin, VersionMixin, Base):
    __tablename__ = "websites"

    domain: Mapped[str] = mapped_column(String(253), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    canonical_website_id: Mapped[int | None] = mapped_column(ForeignKey("websites.id"), nullable=True)
    base_url: Mapped[str] = mapped_column(String(500), nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Ho_Chi_Minh")
    adapter_type: Mapped[str] = mapped_column(String(32), nullable=False, default="manual")
    # Non-secret adapter config. Secrets are referenced by name (secret_ref) only.
    config_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    weight: Mapped[int] = mapped_column(Integer, nullable=False, default=0)  # % allocation (config, not a promise)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")

    last_sync_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    last_sync_success_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    last_sync_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    last_sync_error: Mapped[str | None] = mapped_column(String(500), nullable=True)

    @property
    def allowed_hosts(self) -> set[str]:
        hosts = {self.domain, f"www.{self.domain}"}
        extra = (self.config_json or {}).get("extra_hosts") or []
        hosts.update(h.lower() for h in extra if isinstance(h, str))
        return hosts

    def _cfg_hosts(self, key: str) -> set[str]:
        vals = (self.config_json or {}).get(key) or []
        return {h.lower() for h in vals if isinstance(h, str)}

    @property
    def source_hosts(self) -> set[str]:
        """Hosts allowed as evidence/source pages (own site + configured merchant/partner pages)."""
        return self.allowed_hosts | self._cfg_hosts("source_hosts")

    @property
    def affiliate_hosts(self) -> set[str]:
        return self._cfg_hosts("affiliate_hosts")

    @property
    def allowed_brand_slugs(self) -> set[str]:
        return {b.lower() for b in ((self.config_json or {}).get("allowed_brand_slugs") or []) if isinstance(b, str)}

    @property
    def is_alias(self) -> bool:
        return self.canonical_website_id is not None

    @property
    def is_sync_adapter(self) -> bool:
        return self.adapter_type in SYNC_ADAPTERS
