"""Pydantic request/response models. Datetimes in requests MUST include an offset (AwareDatetime)."""
from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal
from typing import Any, Generic, Literal, TypeVar

from pydantic import AwareDatetime, BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.core.security import ROLES
from app.core.timeutil import valid_timezone
from app.models.website import ADAPTER_TYPES

T = TypeVar("T")
Role = Literal["admin", "editor", "reviewer", "operator", "analyst"]
assert set(Role.__args__) == set(ROLES)  # type: ignore[attr-defined]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PageOut(BaseModel, Generic[T]):
    items: list[T]
    page: int
    page_size: int
    total: int


# ---------- auth / users ----------

class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class UserOut(ORM):
    id: int
    email: str
    full_name: str
    roles: list[str]
    active: bool
    last_login_at: datetime | None = None
    version: int


class UserCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(default="", max_length=255)
    password: str = Field(min_length=12, max_length=256)
    roles: list[Role] = Field(min_length=1)


class UserPatch(BaseModel):
    version: int
    full_name: str | None = Field(default=None, max_length=255)
    roles: list[Role] | None = None
    active: bool | None = None
    password: str | None = Field(default=None, min_length=12, max_length=256)


# ---------- websites ----------

_DOMAIN = re.compile(r"^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


def _check_tz(v: str | None) -> str | None:
    if v is not None and not valid_timezone(v):
        raise ValueError("Timezone không hợp lệ (IANA, VD Asia/Ho_Chi_Minh)")
    return v


class WebsiteBase(BaseModel):
    name: str = Field(default="", max_length=255)
    base_url: str = Field(max_length=500)
    timezone: str = "Asia/Ho_Chi_Minh"
    adapter_type: Literal[ADAPTER_TYPES] = "manual"  # type: ignore[valid-type]
    config_json: dict[str, Any] = Field(default_factory=dict)
    enabled: bool = True
    weight: int = Field(default=0, ge=0, le=100)
    canonical_website_id: int | None = None
    notes: str = Field(default="", max_length=5000)

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        return _check_tz(v)


class WebsiteCreate(WebsiteBase):
    domain: str = Field(max_length=253)

    @field_validator("domain")
    @classmethod
    def _domain(cls, v: str) -> str:
        v = v.strip().lower().rstrip(".")
        if not _DOMAIN.match(v):
            raise ValueError("Domain không hợp lệ")
        return v


class WebsitePatch(BaseModel):
    version: int
    name: str | None = Field(default=None, max_length=255)
    base_url: str | None = Field(default=None, max_length=500)
    timezone: str | None = None
    adapter_type: Literal[ADAPTER_TYPES] | None = None  # type: ignore[valid-type]
    config_json: dict[str, Any] | None = None
    enabled: bool | None = None
    weight: int | None = Field(default=None, ge=0, le=100)
    canonical_website_id: int | None = None
    notes: str | None = Field(default=None, max_length=5000)

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        return _check_tz(v)


class WebsiteOut(ORM):
    id: int
    domain: str
    name: str
    base_url: str
    timezone: str
    adapter_type: str
    config_json: dict[str, Any]
    enabled: bool
    weight: int
    canonical_website_id: int | None
    notes: str
    last_sync_at: datetime | None
    last_sync_success_at: datetime | None
    last_sync_status: str | None
    last_sync_error: str | None
    version: int
    created_at: datetime
    updated_at: datetime


# ---------- brands ----------

class BrandCreate(BaseModel):
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,63}$")
    name: str = Field(min_length=1, max_length=255)
    assets_json: dict[str, Any] = Field(default_factory=dict)
    default_commission_amount: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    currency: str = Field(default="VND", pattern=r"^[A-Z]{3}$")


class BrandPatch(BaseModel):
    version: int
    name: str | None = Field(default=None, min_length=1, max_length=255)
    assets_json: dict[str, Any] | None = None
    default_commission_amount: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")


class BrandOut(ORM):
    id: int
    slug: str
    name: str
    assets_json: dict[str, Any]
    default_commission_amount: Decimal | None
    currency: str
    version: int


# ---------- vouchers ----------

class VoucherCreate(BaseModel):
    website_id: int
    brand_id: int
    external_id: str | None = Field(default=None, max_length=128)
    offer_key: str | None = Field(default=None, max_length=128)
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(default="", max_length=5000)
    conditions: str = Field(default="", max_length=5000)
    source_url: str | None = Field(default=None, max_length=1000)
    landing_url: str | None = Field(default=None, max_length=1000)
    affiliate_url: str | None = Field(default=None, max_length=1500)
    starts_at: AwareDatetime | None = None
    expires_at: AwareDatetime | None = None
    commission_amount: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    currency: str = Field(default="VND", pattern=r"^[A-Z]{3}$")
    # Clients may only create unverified/pending_review vouchers; verification is a separate action.
    status: Literal["unverified", "pending_review"] | None = None


class VoucherPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")  # status/verified_* cannot be set via PATCH (spec §7)

    version: int
    brand_id: int | None = None
    external_id: str | None = Field(default=None, max_length=128)
    offer_key: str | None = Field(default=None, max_length=128)
    title: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=5000)
    conditions: str | None = Field(default=None, max_length=5000)
    source_url: str | None = Field(default=None, max_length=1000)
    landing_url: str | None = Field(default=None, max_length=1000)
    affiliate_url: str | None = Field(default=None, max_length=1500)
    starts_at: AwareDatetime | None = None
    expires_at: AwareDatetime | None = None
    commission_amount: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")


class VoucherVerifyIn(BaseModel):
    version: int
    evidence_ref: str = Field(min_length=3, max_length=1000)
    note: str | None = Field(default=None, max_length=500)


class VoucherRevokeIn(BaseModel):
    version: int
    reason: str = Field(min_length=3, max_length=500)


class VoucherOut(ORM):
    id: int
    website_id: int
    brand_id: int
    external_id: str | None
    offer_key: str
    title: str
    description: str
    conditions: str
    source_url: str | None
    landing_url: str | None
    affiliate_url: str | None
    source_provider: str | None
    starts_at: datetime | None
    expires_at: datetime | None
    status: str
    verified_at: datetime | None
    verified_by: int | None
    evidence_ref: str | None
    source_checked_at: datetime | None
    revoked_reason: str | None
    commission_amount: Decimal | None
    currency: str
    origin: str
    is_demo: bool
    current_revision: int
    version: int
    created_at: datetime
    updated_at: datetime
    stale: bool = False
    eligibility: list[str] = Field(default_factory=list)


class VoucherRevisionOut(ORM):
    revision: int
    payload_hash: str
    snapshot_json: dict[str, Any]
    reason: str
    created_by: int | None
    created_at: datetime


# ---------- ops ----------

class JobOut(ORM):
    id: int
    type: str
    status: str
    payload_json: dict[str, Any]
    result_json: dict[str, Any] | None
    error: str | None
    attempts: int
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class AuditOut(ORM):
    id: int
    actor_id: int | None
    action: str
    object_type: str
    object_id: str | None
    reason: str | None
    sanitized_diff: dict[str, Any] | None
    request_id: str | None
    occurred_at: datetime


class GlobalStopIn(BaseModel):
    paused: bool
    reason: str = Field(min_length=3, max_length=500)
