from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import READ_ROLES, DbDep, Page, check_version, pagination, require_roles
from app.api.schemas import BrandCreate, BrandOut, BrandPatch, PageOut
from app.core.db import utcnow
from app.core.errors import conflict, not_found
from app.models import Brand, User
from app.services import audit

router = APIRouter(tags=["brands"])
READ = Depends(require_roles(*READ_ROLES))
EDIT = Depends(require_roles("editor"))


@router.get("/brands", response_model=PageOut[BrandOut])
def list_brands(pg: Page = Depends(pagination), q: str | None = Query(None, max_length=100),
                db: Session = DbDep, _=READ):
    stmt = select(Brand)
    if q:
        stmt = stmt.where(or_(Brand.slug.contains(q), Brand.name.contains(q)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    items = db.scalars(stmt.order_by(Brand.name).offset(pg.offset).limit(pg.page_size)).all()
    return PageOut(items=items, page=pg.page, page_size=pg.page_size, total=total)


@router.post("/brands", response_model=BrandOut, status_code=201)
def create_brand(body: BrandCreate, db: Session = DbDep, actor: User = EDIT):
    if db.scalar(select(Brand.id).where(Brand.slug == body.slug)):
        raise conflict("Slug brand đã tồn tại", code="duplicate_brand")
    b = Brand(**body.model_dump())
    db.add(b)
    db.flush()
    audit.record(db, actor_id=actor.id, action="brand.create", object_type="brand", object_id=b.id,
                 changes=body.model_dump())
    db.commit()
    return b


@router.get("/brands/{brand_id}", response_model=BrandOut)
def get_brand(brand_id: int, db: Session = DbDep, _=READ):
    b = db.get(Brand, brand_id)
    if not b:
        raise not_found()
    return b


@router.patch("/brands/{brand_id}", response_model=BrandOut)
def patch_brand(brand_id: int, body: BrandPatch, db: Session = DbDep, actor: User = EDIT):
    b = db.get(Brand, brand_id)
    if not b:
        raise not_found()
    check_version(b, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    before = {k: getattr(b, k) for k in data}
    for k, v in data.items():
        setattr(b, k, v)
    b.updated_at = utcnow()
    audit.record(db, actor_id=actor.id, action="brand.update", object_type="brand", object_id=b.id,
                 changes=audit.diff(before, data))
    db.commit()
    db.refresh(b)
    return b
