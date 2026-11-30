"""Login / refresh-rotation / logout. Refresh tokens are stored hashed; reuse revokes the family."""
from __future__ import annotations

import uuid
from dataclasses import dataclass

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import AppError
from app.core.ratelimit import get_limiter
from app.core.security import (
    create_access_token,
    hash_token,
    new_refresh_token,
    refresh_expiry,
    verify_password,
)
from app.models import RefreshToken, User
from app.services import audit


@dataclass
class Session_:
    access_token: str
    expires_in: int
    refresh_token: str
    user: User


def _issue(db: Session, user: User, family_id: str | None = None) -> tuple[str, RefreshToken]:
    raw = new_refresh_token()
    row = RefreshToken(user_id=user.id, token_hash=hash_token(raw), family_id=family_id or str(uuid.uuid4()),
                       expires_at=refresh_expiry())
    db.add(row)
    db.flush()
    return raw, row


def login(db: Session, email: str, password: str, client_ip: str) -> Session_:
    s = get_settings()
    email = email.strip().lower()
    limiter = get_limiter()
    key = f"login:{client_ip}:{email}"
    allowed, retry = limiter.hit(key, s.login_rate_limit, s.login_rate_window_seconds)
    if not allowed:
        raise AppError(429, "rate_limited", "Đăng nhập sai quá nhiều lần, thử lại sau",
                       headers={"Retry-After": str(retry)})
    user = db.scalar(select(User).where(func.lower(User.email) == email))
    ok = verify_password(password, user.password_hash if user else None)
    if not ok or user is None or not user.active:
        audit.record(db, actor_id=user.id if user else None, action="auth.login_failed", object_type="user",
                     object_id=user.id if user else None)
        db.commit()
        raise AppError(401, "invalid_credentials", "Email hoặc mật khẩu không đúng")
    limiter.reset(key)
    user.last_login_at = utcnow()
    raw, _ = _issue(db, user)
    access, ttl = create_access_token(user.id)
    audit.record(db, actor_id=user.id, action="auth.login", object_type="user", object_id=user.id)
    db.commit()
    return Session_(access, ttl, raw, user)


def refresh(db: Session, raw_token: str | None) -> Session_:
    if not raw_token:
        raise AppError(401, "unauthenticated", "Thiếu refresh token")
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    now = utcnow()
    if row is None:
        raise AppError(401, "unauthenticated", "Refresh token không hợp lệ")
    if row.revoked_at is not None:
        # Reuse of a rotated token ⇒ possible theft: revoke the whole family.
        db.execute(update(RefreshToken).where(RefreshToken.family_id == row.family_id,
                                              RefreshToken.revoked_at.is_(None)).values(revoked_at=now))
        audit.record(db, actor_id=row.user_id, action="auth.refresh_reuse_detected", object_type="user",
                     object_id=row.user_id)
        db.commit()
        raise AppError(401, "unauthenticated", "Refresh token đã bị thu hồi")
    if row.expires_at <= now:
        raise AppError(401, "unauthenticated", "Refresh token hết hạn")
    user = db.get(User, row.user_id)
    if user is None or not user.active:
        raise AppError(401, "unauthenticated", "Tài khoản không hoạt động")
    raw, new_row = _issue(db, user, row.family_id)
    row.revoked_at = now
    row.replaced_by_id = new_row.id
    access, ttl = create_access_token(user.id)
    db.commit()
    return Session_(access, ttl, raw, user)


def logout(db: Session, raw_token: str | None) -> None:
    if not raw_token:
        return
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    if row is None:
        return
    db.execute(update(RefreshToken).where(RefreshToken.family_id == row.family_id,
                                          RefreshToken.revoked_at.is_(None)).values(revoked_at=utcnow()))
    audit.record(db, actor_id=row.user_id, action="auth.logout", object_type="user", object_id=row.user_id)
    db.commit()


def revoke_all_for_user(db: Session, user_id: int) -> None:
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=utcnow()))
