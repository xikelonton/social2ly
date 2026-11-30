"""Password hashing (Argon2id), access tokens (JWT) and refresh token helpers."""
from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.core.config import get_settings

_ph = PasswordHasher()  # argon2id by default
_DUMMY_HASH = _ph.hash("dummy-password-for-timing")
JWT_ALG = "HS256"
ROLES = ("admin", "editor", "reviewer", "operator", "analyst")


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        return _ph.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def validate_password_strength(password: str) -> None:
    if len(password) < 12:
        raise ValueError("Mật khẩu tối thiểu 12 ký tự")


def create_access_token(user_id: int, now: datetime | None = None) -> tuple[str, int]:
    s = get_settings()
    now = now or datetime.now(UTC)
    ttl = s.access_token_minutes * 60
    payload = {"sub": str(user_id), "iat": int(now.timestamp()), "exp": int(now.timestamp()) + ttl, "typ": "access"}
    return jwt.encode(payload, s.session_secret, algorithm=JWT_ALG), ttl


def decode_access_token(token: str) -> int | None:
    try:
        data = jwt.decode(token, get_settings().session_secret, algorithms=[JWT_ALG], options={"require": ["exp", "sub"]})
    except jwt.PyJWTError:
        return None
    if data.get("typ") != "access":
        return None
    try:
        return int(data["sub"])
    except (TypeError, ValueError):
        return None


def new_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def refresh_expiry(now: datetime | None = None) -> datetime:
    now = now or datetime.now(UTC)
    return now + timedelta(days=get_settings().refresh_token_days)
