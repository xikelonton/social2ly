from __future__ import annotations

from datetime import UTC, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def parse_aware(value: str) -> datetime:
    """Parse ISO 8601 that MUST carry an offset; returns UTC. Raises ValueError otherwise."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Thiếu thời gian")
    s = value.strip().replace("Z", "+00:00").replace("z", "+00:00")
    try:
        d = datetime.fromisoformat(s)
    except ValueError as e:
        raise ValueError("Thời gian phải theo ISO 8601") from e
    if d.tzinfo is None or d.utcoffset() is None:
        raise ValueError("Thời gian phải có múi giờ, ví dụ 2026-12-01T23:59:00+07:00")
    return d.astimezone(UTC)


def valid_timezone(name: str) -> bool:
    try:
        ZoneInfo(name)
        return True
    except (ZoneInfoNotFoundError, ValueError):
        return False
