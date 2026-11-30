"""Fixed-window rate limiter. Redis when configured, in-memory fallback (single process)."""
from __future__ import annotations

import logging
import threading
import time

from app.core.config import get_settings

log = logging.getLogger("app.ratelimit")


class RateLimiter:
    def __init__(self) -> None:
        self._mem: dict[str, tuple[int, float]] = {}
        self._lock = threading.Lock()
        self._redis = None
        url = get_settings().redis_url
        if url:
            try:
                import redis

                self._redis = redis.Redis.from_url(url, socket_timeout=1, socket_connect_timeout=1)
            except Exception:  # pragma: no cover
                log.warning("redis unavailable for rate limiting, using memory")

    def hit(self, key: str, limit: int, window: int) -> tuple[bool, int]:
        """Register a hit. Returns (allowed, retry_after_seconds)."""
        if self._redis is not None:
            try:
                k = f"rl:{key}"
                n = self._redis.incr(k)
                if n == 1:
                    self._redis.expire(k, window)
                ttl = max(int(self._redis.ttl(k)), 1)
                return n <= limit, ttl
            except Exception:
                log.warning("redis rate limit failed; falling back to memory")
        now = time.monotonic()
        with self._lock:
            count, start = self._mem.get(key, (0, now))
            if now - start >= window:
                count, start = 0, now
            count += 1
            self._mem[key] = (count, start)
            return count <= limit, max(int(window - (now - start)), 1)

    def reset(self, key: str) -> None:
        if self._redis is not None:
            try:
                self._redis.delete(f"rl:{key}")
            except Exception:
                log.warning("redis rate limit reset failed")
        with self._lock:
            self._mem.pop(key, None)


_limiter: RateLimiter | None = None


def get_limiter() -> RateLimiter:
    global _limiter
    if _limiter is None:
        _limiter = RateLimiter()
    return _limiter


def reset_limiter() -> None:
    global _limiter
    _limiter = None
