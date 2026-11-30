"""Website voucher sync (spec §8). Never auto-verifies; never holds a DB transaction during fetch."""
from __future__ import annotations

import logging
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.connectors.sources.base import AdapterConfigError, NormalizedOffer
from app.connectors.sources.registry import get_adapter
from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import AppError
from app.core.netguard import EgressBlocked, FetchError
from app.models import Brand, Job, Voucher, Website
from app.services import audit
from app.services import vouchers as vsvc
from app.services.jobs import handler

log = logging.getLogger("app.sync")
BLOCKING = {"external_id_missing", "title_missing", "brand_missing", "invalid_range", "landing_url_missing"}
SKIP_REPORT_LIMIT = 100


def check_syncable(website: Website) -> None:
    if not website.enabled:
        raise AppError(409, "website_disabled", "Website đang tắt, không tạo job mới")
    if website.is_alias:
        raise AppError(409, "website_is_alias", "Website alias không đồng bộ riêng")
    if not website.is_sync_adapter:
        raise AppError(409, "adapter_not_syncable", "Adapter này không hỗ trợ đồng bộ (dùng nhập tay/CSV)")


def _mark(db: Session, website: Website, status: str, error: str | None, now: datetime) -> None:
    website.last_sync_at = now
    website.last_sync_status = status
    website.last_sync_error = error[:500] if error else None
    if status == "succeeded":
        website.last_sync_success_at = now


def sync_website(db: Session, website_id: int, actor_id: int | None = None, http_client=None,
                 now: datetime | None = None) -> dict:
    website = db.get(Website, website_id)
    if website is None:
        return {"_ok": False, "error": "website_not_found"}
    try:
        check_syncable(website)
        adapter = get_adapter(website, http_client=http_client)
    except (AppError, AdapterConfigError) as e:
        msg = getattr(e, "message", None) or str(e)
        _mark(db, website, "failed", msg, now or utcnow())
        db.commit()
        return {"_ok": False, "error": msg}
    db.commit()  # release any transaction before external calls

    # 1) Fetch all pages (bounded) with no open transaction.
    raw_items: list[dict] = []
    cursor, pages = None, 0
    try:
        while pages < get_settings().source_fetch_max_pages:
            res = adapter.fetch(cursor)
            pages += 1
            raw_items.extend(res.items)
            if not res.next_cursor or res.next_cursor == cursor:
                break
            cursor = res.next_cursor
    except (FetchError, EgressBlocked, AdapterConfigError) as e:
        # Keep existing data; vouchers become stale by TTL and publishing is blocked (spec §8).
        website = db.get(Website, website_id)
        _mark(db, website, "failed", str(e), now or utcnow())
        audit.record(db, actor_id=actor_id, action="website.sync_failed", object_type="website",
                     object_id=website_id, reason=str(e)[:300])
        db.commit()
        return {"_ok": False, "error": str(e)[:300], "pages": pages}

    # 2) Normalize + upsert in one short transaction.
    now = now or utcnow()
    website = db.get(Website, website_id)
    brands = {b.slug: b for b in db.scalars(select(Brand)).all()}
    stats = {"fetched": len(raw_items), "pages": pages, "created": 0, "updated": 0, "unchanged": 0, "skipped": 0}
    skipped: list[dict] = []
    seen: set[str] = set()
    for raw in raw_items:
        offer: NormalizedOffer = adapter.normalize(raw)
        issues = adapter.validate(offer)
        brand = brands.get(offer.brand_slug or "")
        if offer.brand_slug and brand is None:
            issues.append("brand_unknown")
        if offer.external_id in seen:
            issues.append("duplicate_in_source")
        blocking = [i for i in issues if i in BLOCKING or i in ("brand_unknown", "duplicate_in_source")]
        if blocking:
            stats["skipped"] += 1
            if len(skipped) < SKIP_REPORT_LIMIT:
                skipped.append({"external_id": offer.external_id or None, "issues": issues})
            continue
        seen.add(offer.external_id)
        try:
            with db.begin_nested():
                outcome = _upsert(db, website, brand, offer, actor_id, now)
            stats[outcome] += 1
        except AppError as e:
            stats["skipped"] += 1
            if len(skipped) < SKIP_REPORT_LIMIT:
                skipped.append({"external_id": offer.external_id, "issues": [e.code],
                                "details": e.details})
    _mark(db, website, "succeeded", None, now)
    audit.record(db, actor_id=actor_id, action="website.sync", object_type="website", object_id=website_id,
                 changes=stats)
    db.commit()
    return {**stats, "skipped_items": skipped}


def _upsert(db: Session, website: Website, brand: Brand, offer: NormalizedOffer, actor_id: int | None,
            now: datetime) -> str:
    existing = db.scalar(
        select(Voucher).where(Voucher.website_id == website.id, Voucher.external_id == offer.external_id)
    )
    fields = dict(
        brand_id=brand.id, title=offer.title, description=offer.description, conditions=offer.conditions,
        source_url=offer.source_url, landing_url=offer.landing_url, starts_at=offer.starts_at,
        expires_at=offer.expires_at, currency=offer.currency,
    )
    if offer.affiliate_url is not None:
        fields["affiliate_url"] = offer.affiliate_url
    if offer.commission_amount is not None:
        fields["commission_amount"] = offer.commission_amount
    if existing is None:
        data = vsvc.VoucherInput(external_id=offer.external_id, source_provider=offer.source_provider, **fields)
        vsvc.create_voucher(db, website, brand, data, actor_id, origin="sync", now=now)
        return "created"
    if existing.status == "revoked":
        return "unchanged"
    changes = {k: v for k, v in fields.items() if getattr(existing, k) != v}
    existing.source_checked_at = now
    if existing.origin != "sync":
        existing.origin = "sync"
    if not changes:
        return "unchanged"
    vsvc.apply_changes(db, existing, website, changes, actor_id, reason="sync", now=now)
    return "updated"


@handler("website_sync")
def _job_website_sync(db: Session, job: Job) -> dict:
    return sync_website(db, int(job.payload_json["website_id"]), actor_id=job.created_by)
