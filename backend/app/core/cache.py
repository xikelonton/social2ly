"""Tiny TTL cache for read-heavy, non-critical aggregates (analytics). Redis when configured, else per-process.
Never used for authorization or workflow state."""
from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from collections.abc import Callable
from typing import Any

from fastapi.encoders import jsonable_encoder

from app.core.config import get_settings

log = logging.getLogger("app.cache")
_mem: dict[str, tuple[float, Any]] = {}
_lock = threading.Lock()
_redis = None


def _client():
    global _redis
    if _redis is None and get_settings().redis_url:
        try:
            import redis

            _redis = redis.Redis.from_url(get_settings().redis_url, socket_timeout=1, socket_connect_timeout=1)
        except Exception:  # pragma: no cover
            _redis = False
    return _redis or None


def cached(namespace: str, params: dict, ttl: int, compute: Callable[[], Any]) -> Any:
    if ttl <= 0:
        return compute()
    key = f"cache:{namespace}:" + hashlib.sha256(json.dumps(jsonable_encoder(params), sort_keys=True).encode()).hexdigest()[:32]
    r = _client()
    if r is not None:
        try:
            hit = r.get(key)
            if hit is not None:
                return json.loads(hit)
        except Exception:
            log.warning("cache read failed")
    else:
        with _lock:
            ent = _mem.get(key)
            if ent and ent[0] > time.monotonic():
                return ent[1]
    value = jsonable_encoder(compute())
    if r is not None:
        try:
            r.setex(key, ttl, json.dumps(value))
        except Exception:
            log.warning("cache write failed")
    else:
        with _lock:
            _mem[key] = (time.monotonic() + ttl, value)
    return value
