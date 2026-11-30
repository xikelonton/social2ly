"""System-wide switches (global emergency stop)."""
from __future__ import annotations

from sqlalchemy.orm import Session

from app.models import SystemSetting

GLOBAL_PAUSE = "global_pause"


def get_global_pause(db: Session) -> dict:
    row = db.get(SystemSetting, GLOBAL_PAUSE)
    if not row:
        return {"paused": False, "reason": None, "updated_by": None, "updated_at": None}
    return {
        "paused": bool(row.value_json.get("paused")),
        "reason": row.value_json.get("reason"),
        "updated_by": row.updated_by,
        "updated_at": row.updated_at,
    }


def is_globally_paused(db: Session) -> bool:
    return get_global_pause(db)["paused"]


def set_global_pause(db: Session, paused: bool, reason: str | None, actor_id: int) -> None:
    row = db.get(SystemSetting, GLOBAL_PAUSE)
    value = {"paused": paused, "reason": reason}
    if row is None:
        db.add(SystemSetting(key=GLOBAL_PAUSE, value_json=value, updated_by=actor_id))
    else:
        row.value_json = value
        row.updated_by = actor_id
