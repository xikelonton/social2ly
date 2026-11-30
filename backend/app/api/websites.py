from __future__ import annotations

from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import READ_ROLES, DbDep, Page, check_version, pagination, require_roles
from app.api.schemas import JobOut, PageOut, WebsiteCreate, WebsiteOut, WebsitePatch
from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import conflict, invalid, not_found
from app.core.secrets import valid_ref
from app.models import Job, User, Voucher, Website
from app.services import audit
from app.services.jobs import enqueue_job
from app.services.sync import check_syncable

router = APIRouter(tags=["websites"])
READ = Depends(require_roles(*READ_ROLES))
ADMIN = Depends(require_roles("admin"))
EDIT_SYNC = Depends(require_roles("editor"))
_SECRET_LIKE = ("token", "password", "secret", "api_key", "apikey")


def _validate_base_url(domain: str, url: str, extra_hosts: set[str]) -> None:
    p = urlsplit(url)
    host = (p.hostname or "").lower()
    if p.scheme != "https" or p.username or p.password or host not in {domain, f"www.{domain}", *extra_hosts}:
        raise invalid("base_url phải là HTTPS thuộc đúng domain", code="invalid_base_url")


def _validate_config(cfg: dict, adapter_type: str) -> None:
    for k in cfg:
        if any(s in k.lower() for s in _SECRET_LIKE) and not k.lower().endswith("_ref"):
            raise invalid(f"Không lưu secret trong config_json ({k}); dùng secret_ref", code="secret_in_config")
    if cfg.get("secret_ref") and not valid_ref(cfg["secret_ref"]):
        raise invalid("secret_ref chỉ gồm A-Z, 0-9, _", code="invalid_secret_ref")
    extra = cfg.get("extra_hosts", [])
    if not isinstance(extra, list) or not all(isinstance(h, str) for h in extra):
        raise invalid("extra_hosts phải là danh sách host")
    if adapter_type == "mock" and get_settings().is_production:
        raise invalid("Mock adapter bị cấm trong production", code="adapter_forbidden")
    if adapter_type == "json_api" and not cfg.get("endpoint"):
        raise invalid("json_api cần config_json.endpoint", code="adapter_config")
    if adapter_type == "accesstrade" and not cfg.get("merchant_map"):
        raise invalid("accesstrade cần config_json.merchant_map", code="adapter_config")
    for key in ("source_hosts", "affiliate_hosts", "allowed_brand_slugs", "merchants"):
        val = cfg.get(key, [])
        if not isinstance(val, list) or not all(isinstance(h, str) for h in val):
            raise invalid(f"{key} phải là danh sách chuỗi", code="adapter_config")


def _validate_canonical(db: Session, website_id: int | None, canonical_id: int | None) -> None:
    if canonical_id is None:
        return
    if canonical_id == website_id:
        raise invalid("Website không thể là canonical của chính nó")
    target = db.get(Website, canonical_id)
    if target is None:
        raise invalid("canonical_website_id không tồn tại")
    if target.canonical_website_id is not None:
        raise invalid("Canonical phải là website gốc (không trỏ tới alias)", code="canonical_chain")
    if website_id is not None and db.scalar(select(Website.id).where(Website.canonical_website_id == website_id)):
        raise invalid("Website đang là canonical của site khác, không thể thành alias", code="canonical_chain")


def _snap(w: Website) -> dict:
    return {k: getattr(w, k) for k in ("domain", "name", "base_url", "timezone", "adapter_type", "config_json",
                                       "enabled", "weight", "canonical_website_id", "notes")}


@router.get("/websites", response_model=PageOut[WebsiteOut])
def list_websites(pg: Page = Depends(pagination), q: str | None = Query(None, max_length=100),
                  enabled: bool | None = None, db: Session = DbDep, _=READ):
    stmt = select(Website)
    if q:
        stmt = stmt.where(or_(Website.domain.contains(q), Website.name.contains(q)))
    if enabled is not None:
        stmt = stmt.where(Website.enabled == enabled)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    items = db.scalars(stmt.order_by(Website.id).offset(pg.offset).limit(pg.page_size)).all()
    return PageOut(items=items, page=pg.page, page_size=pg.page_size, total=total)


@router.post("/websites", response_model=WebsiteOut, status_code=201)
def create_website(body: WebsiteCreate, db: Session = DbDep, actor: User = ADMIN):
    if body.domain not in get_settings().allowed_domains:
        raise invalid("Domain không nằm trong allowlist (ALLOWED_WEBSITE_DOMAINS)", code="domain_not_allowed")
    if db.scalar(select(Website.id).where(Website.domain == body.domain)):
        raise conflict("Domain đã tồn tại", code="duplicate_domain")
    _validate_config(body.config_json, body.adapter_type)
    _validate_base_url(body.domain, body.base_url, set(body.config_json.get("extra_hosts", [])))
    _validate_canonical(db, None, body.canonical_website_id)
    w = Website(**body.model_dump())
    db.add(w)
    db.flush()
    audit.record(db, actor_id=actor.id, action="website.create", object_type="website", object_id=w.id,
                 changes=_snap(w))
    db.commit()
    return w


@router.get("/websites/{website_id}", response_model=WebsiteOut)
def get_website(website_id: int, db: Session = DbDep, _=READ):
    w = db.get(Website, website_id)
    if not w:
        raise not_found()
    return w


@router.patch("/websites/{website_id}", response_model=WebsiteOut)
def patch_website(website_id: int, body: WebsitePatch, db: Session = DbDep, actor: User = ADMIN):
    w = db.get(Website, website_id)
    if not w:
        raise not_found()
    check_version(w, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    before = _snap(w)
    cfg = data.get("config_json", w.config_json)
    adapter = data.get("adapter_type", w.adapter_type)
    _validate_config(cfg, adapter)
    _validate_base_url(w.domain, data.get("base_url", w.base_url), set(cfg.get("extra_hosts", [])))
    if "canonical_website_id" in data:
        _validate_canonical(db, w.id, data["canonical_website_id"])
        if data["canonical_website_id"] is not None and db.scalar(
            select(func.count(Voucher.id)).where(Voucher.website_id == w.id)
        ):
            raise conflict("Website đã có voucher, không thể chuyển thành alias", code="website_has_vouchers")
    for k, v in data.items():
        setattr(w, k, v)
    w.updated_at = utcnow()
    audit.record(db, actor_id=actor.id, action="website.update", object_type="website", object_id=w.id,
                 changes=audit.diff(before, _snap(w)))
    db.commit()
    db.refresh(w)
    return w


@router.post("/websites/{website_id}/sync", response_model=JobOut, status_code=202)
def sync_website(website_id: int, db: Session = DbDep, actor: User = EDIT_SYNC):
    w = db.get(Website, website_id)
    if not w:
        raise not_found()
    check_syncable(w)
    active = db.scalars(select(Job).where(Job.type == "website_sync", Job.status.in_(("queued", "running")))).all()
    dup = next((j for j in active if j.payload_json.get("website_id") == w.id), None)
    if dup is not None:
        raise conflict("Website đang có job đồng bộ chưa xong", code="sync_in_progress", details={"job_id": dup.id})
    job = enqueue_job(db, "website_sync", {"website_id": w.id}, actor.id)
    audit.record(db, actor_id=actor.id, action="website.sync_requested", object_type="website", object_id=w.id,
                 changes={"job_id": job.id})
    db.commit()
    db.refresh(job)
    from app.workers.dispatch import kick_dispatch

    kick_dispatch()
    return job
