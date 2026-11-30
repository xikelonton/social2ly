from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from fastapi import Depends, Query, Request
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import AppError, conflict, forbidden
from app.core.security import decode_access_token
from app.models import User

DbDep = Depends(get_db)


def get_current_user(request: Request, db: Session = DbDep) -> User:
    auth = request.headers.get("authorization", "")
    scheme, _, token = auth.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise AppError(401, "unauthenticated", "Chưa đăng nhập", headers={"WWW-Authenticate": "Bearer"})
    uid = decode_access_token(token.strip())
    user = db.get(User, uid) if uid else None
    if user is None or not user.active:
        raise AppError(401, "unauthenticated", "Phiên đăng nhập không hợp lệ hoặc đã hết hạn",
                       headers={"WWW-Authenticate": "Bearer"})
    request.state.user_id = user.id
    return user


CurrentUser = Depends(get_current_user)


def require_roles(*roles: str) -> Callable[..., User]:
    """Server-side RBAC. Admin implicitly has every permission."""

    def dep(user: User = CurrentUser) -> User:
        if not user.has_any("admin", *roles):
            raise forbidden()
        return user

    return dep


@dataclass
class Page:
    page: int
    page_size: int

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


def pagination(page: int = Query(1, ge=1, le=100000), page_size: int = Query(20, ge=1, le=100)) -> Page:
    return Page(page, page_size)


# Role groups
READ_ROLES = ("editor", "reviewer", "operator", "analyst")


def check_version(obj, version: int) -> None:
    """Optimistic concurrency check for PATCH-like operations (spec §7)."""
    if obj.version != version:
        raise conflict("Dữ liệu đã bị thay đổi bởi người khác, hãy tải lại", code="version_conflict",
                       details={"current_version": obj.version})
