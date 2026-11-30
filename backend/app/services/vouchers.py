"""Voucher domain logic: validation, revisions, verification, eligibility (spec M02, §8)."""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import AppError, conflict, invalid
from app.core.netguard import is_url_allowed
from app.models import Brand, Voucher, VoucherRevision, Website
from app.services import audit
from app.services.settings import is_globally_paused

MATERIAL_FIELDS = (
    "brand_id", "external_id", "offer_key", "title", "description", "conditions", "source_url",
    "landing_url", "affiliate_url", "starts_at", "expires_at", "commission_amount", "currency",
)
REQUIRED_FOR_REVIEW = ("expires_at", "source_url", "landing_url", "conditions")
INELIGIBLE_STATUSES = ("expired", "revoked")


@dataclass
class Issue:
    field: str
    code: str
    message: str

    def as_dict(self) -> dict:
        return {"field": self.field, "code": self.code, "message": self.message}


@dataclass
class VoucherInput:
    brand_id: int
    title: str
    external_id: str | None = None
    offer_key: str | None = None
    description: str = ""
    conditions: str = ""
    source_url: str | None = None
    landing_url: str | None = None
    affiliate_url: str | None = None
    source_provider: str | None = None
    starts_at: datetime | None = None
    expires_at: datetime | None = None
    commission_amount: Decimal | None = None
    currency: str = "VND"
    extra: dict = field(default_factory=dict)


# ---------- helpers ----------

def _utc(value: Any) -> Any:
    """Normalize aware datetimes to UTC (storage + API output are always UTC)."""
    if isinstance(value, datetime):
        if value.tzinfo is None:
            raise invalid("Thời gian phải có múi giờ")
        return value.astimezone(UTC)
    return value


def _slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.replace("đ", "d").replace("Đ", "D"))
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def compute_offer_key(brand_slug: str, title: str, expires_at: datetime | None) -> str:
    """Cross-domain identity of a real-world offer: same brand + normalized title + expiry date."""
    basis = f"{brand_slug}|{_slugify(title)}|{expires_at.date().isoformat() if expires_at else '-'}"
    return f"{brand_slug}:{hashlib.sha1(basis.encode(), usedforsecurity=False).hexdigest()[:16]}"


def snapshot(v: Voucher) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for f in MATERIAL_FIELDS:
        val = getattr(v, f)
        if isinstance(val, datetime):
            val = val.isoformat()
        elif isinstance(val, Decimal):
            val = str(val.quantize(Decimal("0.01")))
        out[f] = val
    return out


def snapshot_hash(snap: dict) -> str:
    return hashlib.sha256(json.dumps(snap, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def missing_review_fields(v: Voucher | VoucherInput) -> list[str]:
    return [f for f in REQUIRED_FOR_REVIEW if not getattr(v, f)]


def validate_fields(website: Website, data: VoucherInput | Voucher, now: datetime | None = None) -> list[Issue]:
    now = now or utcnow()
    issues: list[Issue] = []
    if not (data.title or "").strip():
        issues.append(Issue("title", "required", "Thiếu tiêu đề"))
    if data.landing_url and not is_url_allowed(data.landing_url, website.allowed_hosts):
        issues.append(Issue("landing_url", "host_not_allowed", f"landing_url phải là HTTPS thuộc domain {website.domain}"))
    if data.source_url and not is_url_allowed(data.source_url, website.source_hosts):
        issues.append(Issue("source_url", "host_not_allowed",
                            f"source_url phải là HTTPS thuộc {website.domain} hoặc source_hosts đã cấu hình"))
    aff = getattr(data, "affiliate_url", None)
    if aff and not is_url_allowed(aff, website.affiliate_hosts):
        issues.append(Issue("affiliate_url", "host_not_allowed", "affiliate_url phải thuộc affiliate_hosts đã cấu hình"))
    if data.starts_at and data.expires_at and data.starts_at >= data.expires_at:
        issues.append(Issue("expires_at", "invalid_range", "Hạn dùng phải sau thời điểm bắt đầu"))
    if data.expires_at and data.expires_at <= now:
        issues.append(Issue("expires_at", "expired", "Ưu đãi đã hết hạn"))
    if data.currency and not re.fullmatch(r"[A-Z]{3}", data.currency):
        issues.append(Issue("currency", "invalid", "Mã tiền tệ ISO 4217 (VD: VND)"))
    if data.commission_amount is not None and data.commission_amount < 0:
        issues.append(Issue("commission_amount", "invalid", "Hoa hồng không được âm"))
    return issues


def ensure_website_accepts_vouchers(website: Website) -> None:
    if website.is_alias:
        raise invalid("Website này là alias; hãy nhập voucher vào website canonical", code="website_is_alias")


def _add_revision(db: Session, v: Voucher, reason: str, actor_id: int | None) -> VoucherRevision:
    snap = snapshot(v)
    v.current_revision = (v.current_revision or 0) + 1
    rev = VoucherRevision(
        voucher_id=v.id, revision=v.current_revision, payload_hash=snapshot_hash(snap),
        snapshot_json=snap, reason=reason, created_by=actor_id,
    )
    db.add(rev)
    return rev


def _status_after_change(v: Voucher) -> str:
    return "pending_review" if missing_review_fields(v) else "unverified"


def on_material_change(db: Session, v: Voucher, actor_id: int | None, reason: str) -> None:
    """Hook: any material change invalidates verification (and, from M2, related post approvals)."""
    if v.status in INELIGIBLE_STATUSES:
        return
    if v.status == "verified":
        audit.record(db, actor_id=actor_id, action="voucher.verification_invalidated", object_type="voucher",
                     object_id=v.id, reason=reason)
    v.status = _status_after_change(v)
    v.verified_at = None
    v.verified_by = None
    v.evidence_ref = None
    from app.services.posts import invalidate_posts_for_voucher

    invalidate_posts_for_voucher(db, v.id, actor_id, f"voucher_changed:{reason}")


# ---------- commands ----------

def create_voucher(
    db: Session, website: Website, brand: Brand, data: VoucherInput, actor_id: int | None,
    origin: str = "manual", is_demo: bool = False, now: datetime | None = None,
) -> Voucher:
    ensure_website_accepts_vouchers(website)
    data.starts_at, data.expires_at = _utc(data.starts_at), _utc(data.expires_at)
    if is_demo and not get_settings().demo_allowed:
        raise AppError(403, "demo_forbidden", "Không được tạo dữ liệu demo trong môi trường này")
    issues = validate_fields(website, data, now)
    if issues:
        raise invalid("Voucher không hợp lệ", details=[i.as_dict() for i in issues])
    if data.external_id and db.scalar(
        select(Voucher.id).where(Voucher.website_id == website.id, Voucher.external_id == data.external_id)
    ):
        raise conflict("Voucher trùng external_id trên website này", code="duplicate_voucher")
    v = Voucher(
        website_id=website.id, brand_id=brand.id, external_id=data.external_id or None,
        offer_key=data.offer_key or compute_offer_key(brand.slug, data.title, data.expires_at),
        title=data.title.strip(), description=data.description or "", conditions=data.conditions or "",
        source_url=data.source_url, landing_url=data.landing_url, affiliate_url=data.affiliate_url,
        source_provider=data.source_provider, starts_at=data.starts_at,
        expires_at=data.expires_at, commission_amount=data.commission_amount if data.commission_amount is not None
        else brand.default_commission_amount, currency=data.currency or "VND", origin=origin, is_demo=is_demo,
        created_by=actor_id, status="unverified",
    )
    v.status = _status_after_change(v)
    if origin == "sync":
        v.source_checked_at = now or utcnow()
    db.add(v)
    db.flush()
    _add_revision(db, v, "create" if origin != "sync" else "sync_create", actor_id)
    audit.record(db, actor_id=actor_id, action="voucher.create", object_type="voucher", object_id=v.id,
                 changes={"after": snapshot(v), "status": v.status, "origin": origin})
    db.flush()  # persist current_revision now so the returned version is final
    return v


def apply_changes(
    db: Session, v: Voucher, website: Website, changes: dict[str, Any], actor_id: int | None,
    reason: str = "edit", now: datetime | None = None,
) -> bool:
    """Apply field changes. Returns True if a material change (new revision) happened."""
    if v.status == "revoked":
        raise conflict("Voucher đã bị thu hồi, không thể sửa", code="voucher_revoked")
    before = snapshot(v)
    for k, val in changes.items():
        if k not in MATERIAL_FIELDS:
            raise invalid(f"Không được sửa trường {k}")
        setattr(v, k, _utc(val))
    if "brand_id" in changes or "title" in changes or "expires_at" in changes:
        if "offer_key" not in changes:
            brand = db.get(Brand, v.brand_id)
            if brand is None:
                raise invalid("Brand không tồn tại")
            v.offer_key = compute_offer_key(brand.slug, v.title, v.expires_at)
    issues = [i for i in validate_fields(website, v, now) if not (reason == "sync" and i.code == "expired")]
    if issues:
        raise invalid("Voucher không hợp lệ", details=[i.as_dict() for i in issues])
    after = snapshot(v)
    if after == before:
        return False
    _add_revision(db, v, reason, actor_id)
    on_material_change(db, v, actor_id, reason)
    audit.record(db, actor_id=actor_id, action=f"voucher.{reason}", object_type="voucher", object_id=v.id,
                 changes=audit.diff(before, after))
    return True


def verify_voucher(
    db: Session, v: Voucher, website: Website, actor_id: int, evidence_ref: str, note: str | None = None,
    now: datetime | None = None,
) -> Voucher:
    now = now or utcnow()
    if v.status in INELIGIBLE_STATUSES:
        raise conflict(f"Voucher ở trạng thái {v.status}, không thể xác minh", code="invalid_state")
    if not evidence_ref or not evidence_ref.strip():
        raise invalid("Bắt buộc có evidence_ref (bằng chứng kiểm chứng)", code="evidence_required")
    if not website.enabled:
        raise conflict("Website đang tắt", code="website_disabled")
    missing = missing_review_fields(v)
    issues = [Issue(f, "required", f"Thiếu {f}") for f in missing] + validate_fields(website, v, now)
    if issues:
        raise invalid("Voucher chưa đủ điều kiện xác minh", code="not_verifiable", details=[i.as_dict() for i in issues])
    if v.starts_at and v.starts_at > now + timedelta(days=365):
        raise invalid("Thời điểm bắt đầu không hợp lý", code="not_verifiable")
    v.status = "verified"
    v.verified_at = now
    v.verified_by = actor_id
    v.evidence_ref = evidence_ref.strip()[:1000]
    if not website.is_sync_adapter:
        v.source_checked_at = now
    audit.record(db, actor_id=actor_id, action="voucher.verify", object_type="voucher", object_id=v.id,
                 changes={"evidence_ref": v.evidence_ref, "revision": v.current_revision}, reason=note)
    return v


def revoke_voucher(db: Session, v: Voucher, actor_id: int, reason: str) -> Voucher:
    if not reason or not reason.strip():
        raise invalid("Bắt buộc nhập lý do thu hồi", code="reason_required")
    if v.status == "revoked":
        raise conflict("Voucher đã bị thu hồi", code="invalid_state")
    prev = v.status
    v.status = "revoked"
    v.revoked_reason = reason.strip()[:500]
    from app.services.posts import cancel_pending_posts

    cancel_pending_posts(db, actor_id, f"voucher_revoked: {reason.strip()[:200]}", voucher_id=v.id)
    audit.record(db, actor_id=actor_id, action="voucher.revoke", object_type="voucher", object_id=v.id,
                 changes={"status": {"from": prev, "to": "revoked"}}, reason=reason)
    return v


def expire_due(db: Session, now: datetime | None = None) -> int:
    now = now or utcnow()
    res = db.execute(
        update(Voucher)
        .where(Voucher.status.in_(("unverified", "pending_review", "verified")), Voucher.expires_at.is_not(None),
               Voucher.expires_at <= now)
        .values(status="expired", version=Voucher.version + 1, updated_at=now)
        .execution_options(synchronize_session=False)
    )
    return res.rowcount or 0


# ---------- queries ----------

def is_stale(v: Voucher, website: Website, now: datetime | None = None) -> bool:
    """Only synced sources can go stale: last confirmation from source older than TTL (spec §8)."""
    if not website.is_sync_adapter or v.origin != "sync":
        return False
    now = now or utcnow()
    ttl_h = int((website.config_json or {}).get("stale_ttl_hours") or get_settings().voucher_stale_ttl_hours)
    return v.source_checked_at is None or now - v.source_checked_at > timedelta(hours=ttl_h)


def eligibility_reasons(db: Session, v: Voucher, website: Website, now: datetime | None = None,
                        paused: bool | None = None) -> list[str]:
    """Empty list ⇒ the voucher may be used for publishing. Re-run right before any publish."""
    now = now or utcnow()
    reasons: list[str] = []
    if (is_globally_paused(db) if paused is None else paused):
        reasons.append("global_pause")
    if not website.enabled:
        reasons.append("website_disabled")
    if website.is_alias:
        reasons.append("website_is_alias")
    if v.status != "verified":
        reasons.append(f"status_{v.status}")
    if v.is_demo and not get_settings().demo_allowed:
        reasons.append("demo_data")
    if v.is_demo and get_settings().app_env != "test":
        # Demo vouchers are never publishable for real, in any environment except automated tests.
        reasons.append("demo_never_published")
    if v.starts_at and v.starts_at > now:
        reasons.append("not_started")
    if not v.expires_at or v.expires_at <= now:
        reasons.append("expired")
    if missing_review_fields(v):
        reasons.append("missing_required_fields")
    if is_stale(v, website, now):
        reasons.append("stale_source")
    return reasons
