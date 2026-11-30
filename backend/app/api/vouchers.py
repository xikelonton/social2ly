from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, File, Header, Query, UploadFile
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import READ_ROLES, DbDep, Page, check_version, pagination, require_roles
from app.api.schemas import (
    PageOut,
    VoucherCreate,
    VoucherOut,
    VoucherPatch,
    VoucherRevisionOut,
    VoucherRevokeIn,
    VoucherVerifyIn,
)
from app.core.db import utcnow
from app.core.errors import invalid, not_found
from app.models import Brand, User, Voucher, VoucherRevision, Website
from app.models.voucher import VOUCHER_STATUSES
from app.services import csv_import, idempotency
from app.services import vouchers as svc
from app.services.settings import is_globally_paused

router = APIRouter(tags=["vouchers"])
READ = Depends(require_roles(*READ_ROLES))
EDIT = Depends(require_roles("editor"))
VERIFY = Depends(require_roles("editor", "reviewer"))


def _out(db: Session, v: Voucher, website: Website | None = None, paused: bool | None = None) -> VoucherOut:
    website = website or db.get(Website, v.website_id)
    now = utcnow()
    out = VoucherOut.model_validate(v)
    out.stale = svc.is_stale(v, website, now)
    out.eligibility = svc.eligibility_reasons(db, v, website, now, paused=paused)
    return out


def _load(db: Session, voucher_id: int) -> tuple[Voucher, Website]:
    v = db.get(Voucher, voucher_id)
    if not v:
        raise not_found("Không tìm thấy voucher")
    return v, db.get(Website, v.website_id)


@router.get("/vouchers", response_model=PageOut[VoucherOut])
def list_vouchers(
    pg: Page = Depends(pagination),
    website_id: int | None = None,
    brand_id: int | None = None,
    status: Literal[VOUCHER_STATUSES] | None = None,  # type: ignore[valid-type]
    q: str | None = Query(None, max_length=100),
    expires_before: AwareDatetime | None = None,
    sort: Literal["expires_at", "-created_at", "title"] = "-created_at",
    db: Session = DbDep,
    _=READ,
):
    stmt = select(Voucher)
    if website_id:
        stmt = stmt.where(Voucher.website_id == website_id)
    if brand_id:
        stmt = stmt.where(Voucher.brand_id == brand_id)
    if status:
        stmt = stmt.where(Voucher.status == status)
    if q:
        stmt = stmt.where(or_(Voucher.title.contains(q), Voucher.external_id.contains(q), Voucher.offer_key == q))
    if expires_before:
        stmt = stmt.where(Voucher.expires_at < expires_before)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    order = {"expires_at": Voucher.expires_at.asc(), "-created_at": Voucher.id.desc(), "title": Voucher.title}[sort]
    rows = db.scalars(stmt.order_by(order).offset(pg.offset).limit(pg.page_size)).all()
    sites = {w.id: w for w in db.scalars(select(Website)).all()}
    paused = is_globally_paused(db)
    return PageOut(items=[_out(db, v, sites[v.website_id], paused) for v in rows], page=pg.page,
                   page_size=pg.page_size, total=total)


@router.post("/vouchers", response_model=VoucherOut, status_code=201)
def create_voucher(body: VoucherCreate, db: Session = DbDep, actor: User = EDIT,
                   idempotency_key: str | None = Header(None, alias="Idempotency-Key")):
    key = idempotency.check_key(idempotency_key)
    req_hash = idempotency.payload_hash(body.model_dump())
    prior = idempotency.lookup(db, actor.id, "POST /vouchers", key, req_hash)
    if prior:
        return JSONResponse(prior.response_json, status_code=prior.status_code)
    website = db.get(Website, body.website_id)
    brand = db.get(Brand, body.brand_id)
    if website is None or brand is None:
        raise invalid("website_id hoặc brand_id không tồn tại", code="invalid_reference")
    data = svc.VoucherInput(**body.model_dump(exclude={"website_id", "status"}))
    v = svc.create_voucher(db, website, brand, data, actor.id, origin="manual")
    if body.status == "pending_review":
        v.status = "pending_review"
    out = _out(db, v, website)
    idempotency.store(db, actor.id, "POST /vouchers", key, req_hash, 201, out.model_dump(mode="json"))
    db.commit()
    return out


@router.post("/vouchers/import")
async def import_vouchers(
    file: UploadFile = File(...),
    mode: Literal["preview", "commit"] = Query("preview"),
    db: Session = DbDep,
    actor: User = EDIT,
    idempotency_key: str | None = Header(None, alias="Idempotency-Key"),
):
    content = await file.read(csv_import.MAX_BYTES + 1)
    if mode == "preview":
        rows = csv_import.analyze(db, content)
        db.rollback()
        return {"mode": "preview", "summary": csv_import.summary(rows), "rows": [r.public() for r in rows]}
    key = idempotency.check_key(idempotency_key)
    req_hash = idempotency.payload_hash({"sha": idempotency.payload_hash(content.decode("utf-8", "replace"))})
    prior = idempotency.lookup(db, actor.id, "POST /vouchers/import", key, req_hash)
    if prior:
        return JSONResponse(prior.response_json, status_code=prior.status_code)
    rows = csv_import.analyze(db, content)
    result = {"mode": "commit", **csv_import.commit(db, rows, actor.id)}
    idempotency.store(db, actor.id, "POST /vouchers/import", key, req_hash, 200, result)
    db.commit()
    return result


@router.get("/vouchers/{voucher_id}", response_model=VoucherOut)
def get_voucher(voucher_id: int, db: Session = DbDep, _=READ):
    v, w = _load(db, voucher_id)
    return _out(db, v, w)


@router.get("/vouchers/{voucher_id}/revisions", response_model=list[VoucherRevisionOut])
def list_revisions(voucher_id: int, db: Session = DbDep, _=READ):
    _load(db, voucher_id)
    return db.scalars(select(VoucherRevision).where(VoucherRevision.voucher_id == voucher_id)
                      .order_by(VoucherRevision.revision.desc())).all()


@router.patch("/vouchers/{voucher_id}", response_model=VoucherOut)
def patch_voucher(voucher_id: int, body: VoucherPatch, db: Session = DbDep, actor: User = EDIT):
    v, w = _load(db, voucher_id)
    check_version(v, body.version)
    changes = body.model_dump(exclude_unset=True, exclude={"version"})
    if "brand_id" in changes and db.get(Brand, changes["brand_id"]) is None:
        raise invalid("brand_id không tồn tại", code="invalid_reference")
    for k in ("title",):
        if k in changes and changes[k] is None:
            raise invalid(f"{k} không được rỗng")
    if svc.apply_changes(db, v, w, changes, actor.id):
        v.updated_at = utcnow()
    db.commit()
    db.refresh(v)
    return _out(db, v, w)


@router.post("/vouchers/{voucher_id}/verify", response_model=VoucherOut)
def verify_voucher(voucher_id: int, body: VoucherVerifyIn, db: Session = DbDep, actor: User = VERIFY):
    v, w = _load(db, voucher_id)
    check_version(v, body.version)
    svc.verify_voucher(db, v, w, actor.id, body.evidence_ref, body.note)
    db.commit()
    db.refresh(v)
    return _out(db, v, w)


@router.post("/vouchers/{voucher_id}/revoke", response_model=VoucherOut)
def revoke_voucher(voucher_id: int, body: VoucherRevokeIn, db: Session = DbDep, actor: User = VERIFY):
    v, w = _load(db, voucher_id)
    check_version(v, body.version)
    svc.revoke_voucher(db, v, actor.id, body.reason)
    db.commit()
    db.refresh(v)
    return _out(db, v, w)

