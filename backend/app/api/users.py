from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import DbDep, Page, check_version, pagination, require_roles
from app.api.schemas import PageOut, UserCreate, UserOut, UserPatch
from app.core.db import utcnow
from app.core.errors import conflict, invalid, not_found
from app.core.security import hash_password
from app.models import User, UserRole
from app.services import audit
from app.services.auth import revoke_all_for_user

router = APIRouter(tags=["users"])
ADMIN = Depends(require_roles("admin"))


@router.get("/users", response_model=PageOut[UserOut])
def list_users(pg: Page = Depends(pagination), db: Session = DbDep, _=ADMIN):
    total = db.scalar(select(func.count(User.id)))
    items = db.scalars(select(User).order_by(User.id).offset(pg.offset).limit(pg.page_size)).all()
    return PageOut(items=items, page=pg.page, page_size=pg.page_size, total=total)


@router.post("/users", response_model=UserOut, status_code=201)
def create_user(body: UserCreate, db: Session = DbDep, actor: User = ADMIN):
    email = body.email.lower()
    if db.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise conflict("Email đã tồn tại", code="duplicate_email")
    u = User(email=email, full_name=body.full_name, password_hash=hash_password(body.password), active=True)
    u.role_rows = [UserRole(role=r) for r in sorted(set(body.roles))]
    db.add(u)
    db.flush()
    audit.record(db, actor_id=actor.id, action="user.create", object_type="user", object_id=u.id,
                 changes={"email": email, "roles": u.roles})
    db.commit()
    return u


@router.get("/users/{user_id}", response_model=UserOut)
def get_user(user_id: int, db: Session = DbDep, _=ADMIN):
    u = db.get(User, user_id)
    if not u:
        raise not_found()
    return u


@router.patch("/users/{user_id}", response_model=UserOut)
def patch_user(user_id: int, body: UserPatch, db: Session = DbDep, actor: User = ADMIN):
    u = db.get(User, user_id)
    if not u:
        raise not_found()
    check_version(u, body.version)
    changes: dict = {}
    if body.full_name is not None:
        changes["full_name"] = {"from": u.full_name, "to": body.full_name}
        u.full_name = body.full_name
    if body.roles is not None:
        new_roles = sorted(set(body.roles))
        if not new_roles:
            raise invalid("Cần ít nhất một vai trò")
        if u.id == actor.id and "admin" not in new_roles:
            raise invalid("Không thể tự gỡ quyền admin của chính mình", code="self_lockout")
        changes["roles"] = {"from": u.roles, "to": new_roles}
        # Diff instead of replacing the collection (avoids INSERT-before-DELETE unique violations).
        for row in [r for r in u.role_rows if r.role not in new_roles]:
            u.role_rows.remove(row)
        have = {r.role for r in u.role_rows}
        u.role_rows.extend(UserRole(role=r) for r in new_roles if r not in have)
    if body.active is not None:
        if u.id == actor.id and not body.active:
            raise invalid("Không thể tự vô hiệu hóa tài khoản của mình", code="self_lockout")
        changes["active"] = {"from": u.active, "to": body.active}
        u.active = body.active
        if not body.active:
            revoke_all_for_user(db, u.id)
    if body.password is not None:
        u.password_hash = hash_password(body.password)
        changes["password"] = "changed"
        revoke_all_for_user(db, u.id)
    u.updated_at = utcnow()  # force a row UPDATE so version increments even for role-only changes
    audit.record(db, actor_id=actor.id, action="user.update", object_type="user", object_id=u.id, changes=changes)
    db.commit()
    db.refresh(u)
    return u
