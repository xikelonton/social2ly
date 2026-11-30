"""Idempotency-Key support: same key + same payload → replay; different payload → 409 (spec §7)."""
from __future__ import annotations

import hashlib
import json
from typing import Any

from fastapi.encoders import jsonable_encoder
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import conflict, invalid
from app.models import IdempotencyKey


def payload_hash(payload: Any) -> str:
    raw = json.dumps(jsonable_encoder(payload), sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def check_key(key: str | None) -> str | None:
    if key is None:
        return None
    key = key.strip()
    if not key or len(key) > 128:
        raise invalid("Idempotency-Key không hợp lệ (1-128 ký tự)")
    return key


def lookup(db: Session, user_id: int, endpoint: str, key: str | None, req_hash: str) -> IdempotencyKey | None:
    if not key:
        return None
    row = db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.user_id == user_id, IdempotencyKey.endpoint == endpoint, IdempotencyKey.key == key
        )
    )
    if row and row.request_hash != req_hash:
        raise conflict("Idempotency-Key đã dùng với payload khác", code="idempotency_conflict")
    return row


def store(db: Session, user_id: int, endpoint: str, key: str | None, req_hash: str, status: int, response: Any) -> None:
    """Must be called inside the same transaction as the business write."""
    if not key:
        return
    db.add(
        IdempotencyKey(
            user_id=user_id, endpoint=endpoint, key=key, request_hash=req_hash,
            status_code=status, response_json=jsonable_encoder(response),
        )
    )
    try:
        db.flush()
    except IntegrityError as e:  # concurrent request with same key won the race
        raise conflict("Yêu cầu với Idempotency-Key này đang/đã được xử lý", code="idempotency_conflict") from e
