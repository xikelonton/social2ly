from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator

from app.api.schemas import ORM, _check_tz

Channel = Literal["facebook_group", "facebook_page", "telegram_channel"]


# ---------- destinations ----------

class DestinationCreate(BaseModel):
    channel: Channel
    name: str = Field(min_length=1, max_length=255)
    url: str = Field(max_length=500)
    timezone: str = "Asia/Ho_Chi_Minh"
    rules_text: str = Field(default="", max_length=10000)
    max_posts_per_window: int = Field(default=1, ge=1, le=50)
    window_minutes: int = Field(default=1440, ge=10, le=43200)
    dedup_window_days: int = Field(default=7, ge=0, le=365)
    use_redirect: bool = False
    allowed_brand_slugs: list[str] = Field(default_factory=list, max_length=50)
    secret_ref: str | None = Field(default=None, pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    notes: str = Field(default="", max_length=5000)

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v):
        return _check_tz(v)


class DestinationPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")  # permission_status only via verify/revoke
    version: int
    name: str | None = Field(default=None, min_length=1, max_length=255)
    url: str | None = Field(default=None, max_length=500)
    enabled: bool | None = None
    timezone: str | None = None
    rules_text: str | None = Field(default=None, max_length=10000)
    max_posts_per_window: int | None = Field(default=None, ge=1, le=50)
    window_minutes: int | None = Field(default=None, ge=10, le=43200)
    dedup_window_days: int | None = Field(default=None, ge=0, le=365)
    use_redirect: bool | None = None
    allowed_brand_slugs: list[str] | None = Field(default=None, max_length=50)
    secret_ref: str | None = Field(default=None, pattern=r"^[A-Z][A-Z0-9_]{1,63}$")
    notes: str | None = Field(default=None, max_length=5000)

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v):
        return _check_tz(v)


class DestinationVerifyIn(BaseModel):
    version: int
    allows_affiliate: bool
    evidence_ref: str = Field(min_length=3, max_length=1000)
    rules_text: str | None = Field(default=None, max_length=10000)


class ReasonIn(BaseModel):
    version: int
    reason: str = Field(min_length=3, max_length=1000)


class DestinationOut(ORM):
    id: int
    channel: str
    external_id: str
    name: str
    url: str
    enabled: bool
    timezone: str
    permission_status: str
    allows_affiliate: bool
    rules_text: str
    evidence_ref: str | None
    checked_at: datetime | None
    checked_by: int | None
    revoked_reason: str | None
    max_posts_per_window: int
    window_minutes: int
    dedup_window_days: int
    use_redirect: bool
    allowed_brand_slugs: list[str]
    secret_ref: str | None
    paused_reason: str | None
    credential_set_at: datetime | None = None
    credential_expires_at: datetime | None = None
    has_credential: bool = False
    notes: str
    version: int
    created_at: datetime


# ---------- templates ----------

class TemplateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    channel: Channel | None = None
    brand_id: int | None = None
    content_type: Literal["offer", "guide", "tip", "review", "compare", "news", "bogo"] = "offer"
    body: str = Field(min_length=10, max_length=4000)
    active: bool = True


class TemplatePatch(BaseModel):
    version: int
    name: str | None = Field(default=None, min_length=1, max_length=255)
    body: str | None = Field(default=None, min_length=10, max_length=4000)
    active: bool | None = None


class TemplateOut(ORM):
    id: int
    name: str
    channel: str | None
    brand_id: int | None
    content_type: str
    body: str
    active: bool
    version: int


# ---------- campaigns ----------

class CampaignCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{1,63}$")
    brand_id: int | None = None
    start_at: AwareDatetime
    end_at: AwareDatetime
    allocation_json: dict[str, int] = Field(default_factory=dict)
    audience: str = Field(default="", max_length=500)
    cost_budget: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    currency: str = Field(default="VND", pattern=r"^[A-Z]{3}$")
    notes: str = Field(default="", max_length=5000)


class CampaignPatch(BaseModel):
    version: int
    name: str | None = Field(default=None, min_length=1, max_length=255)
    start_at: AwareDatetime | None = None
    end_at: AwareDatetime | None = None
    status: Literal["draft", "active", "paused", "ended", "cancelled"] | None = None
    allocation_json: dict[str, int] | None = None
    audience: str | None = Field(default=None, max_length=500)
    cost_budget: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    notes: str | None = Field(default=None, max_length=5000)


class CampaignOut(ORM):
    id: int
    name: str
    slug: str
    brand_id: int | None
    start_at: datetime
    end_at: datetime
    status: str
    allocation_json: dict[str, Any]
    audience: str
    cost_budget: Decimal | None
    currency: str
    owner_id: int | None
    notes: str
    version: int


class GenerateIn(BaseModel):
    voucher_ids: list[int] = Field(min_length=1, max_length=200)
    destination_ids: list[int] = Field(min_length=1, max_length=100)
    template_id: int | None = None
    banner_size: Literal["1080x1080", "1080x1350"] | None = "1080x1080"
    propose_schedule: bool = True
    content_type: Literal["offer", "guide"] = "offer"


# ---------- posts ----------

class PostOut(ORM):
    id: int
    campaign_id: int
    voucher_id: int
    voucher_revision: int
    offer_key: str
    destination_id: int
    website_id: int
    template_id: int | None
    content_type: str
    scheduled_at: datetime | None
    headline: str
    body: str
    link_url: str
    media_id: int | None
    content_hash: str
    status: str
    approval_id: int | None
    external_post_id: str | None
    permalink: str | None
    manual_outcome: str | None
    evidence_level: str | None
    reported_by: int | None
    reported_at: datetime | None
    published_at: datetime | None
    last_error: str | None
    created_by: int | None
    version: int
    created_at: datetime
    updated_at: datetime
    guard: list[str] = Field(default_factory=list)


class PostPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")  # status/approval can't be set directly (spec §7)
    version: int
    body: str | None = Field(default=None, min_length=10, max_length=5000)
    headline: str | None = Field(default=None, max_length=255)
    media_id: int | None = None
    scheduled_at: AwareDatetime | None = None


class VersionIn(BaseModel):
    version: int
    note: str | None = Field(default=None, max_length=1000)


class ScheduleIn(BaseModel):
    version: int
    scheduled_at: AwareDatetime | None = None


class ManualConfirmIn(BaseModel):
    version: int
    outcome: Literal["posted", "pending_admin", "failed"]
    permalink: str | None = Field(default=None, max_length=1000)
    note: str | None = Field(default=None, max_length=1000)


class BannerIn(BaseModel):
    version: int
    size: Literal["1080x1080", "1080x1350"] = "1080x1080"


class MediaOut(ORM):
    id: int
    mime: str
    checksum: str
    size_bytes: int
    rights_source: str
    width: int
    height: int
    alt_text: str
    voucher_id: int | None
    voucher_revision: int | None
    kind: str
    created_at: datetime


class ApprovalOut(ORM):
    id: int
    content_hash: str
    decision: str
    reviewer_id: int | None
    reason: str | None
    decided_at: datetime


# ---------- M3 ----------

class CredentialIn(BaseModel):
    version: int
    token: str = Field(min_length=10, max_length=4000, repr=False)
    expires_at: AwareDatetime | None = None


class ReconcileIn(BaseModel):
    version: int
    outcome: Literal["published", "not_published"]
    external_id: str | None = Field(default=None, max_length=255)
    permalink: str | None = Field(default=None, max_length=1000)
    note: str = Field(min_length=3, max_length=1000)


class AttemptOut(ORM):
    attempt_no: int
    provider: str
    outcome: str
    provider_code: str | None
    sanitized_error: str | None
    external_id: str | None
    retry_after_seconds: int | None
    started_at: datetime
    ended_at: datetime | None


class NotificationOut(ORM):
    id: int
    kind: str
    severity: str
    title: str
    body: str
    object_type: str | None
    object_id: str | None
    created_at: datetime
    acknowledged_at: datetime | None
    acknowledged_by: int | None


class CalendarItem(ORM):
    """Light calendar row (no body) — keeps the week view fast at pilot scale."""
    id: int
    status: str
    scheduled_at: datetime | None
    destination_id: int
    website_id: int
    campaign_id: int
    voucher_id: int
    headline: str
    version: int
