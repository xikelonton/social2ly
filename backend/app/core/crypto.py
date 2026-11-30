"""Symmetric encryption for provider credentials (Fernet, key derived from ENCRYPTION_KEY)."""
from __future__ import annotations

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings
from app.core.errors import AppError


def _fernet() -> Fernet:
    key = get_settings().encryption_key
    if len(key) < 32:
        raise AppError(409, "encryption_not_configured", "ENCRYPTION_KEY (>=32 ký tự) chưa được cấu hình")
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(key.encode()).digest()))


def encrypt(plaintext: str) -> str:
    return _fernet().encrypt(plaintext.encode()).decode()


def decrypt(token: str) -> str | None:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except (InvalidToken, AppError):
        return None
