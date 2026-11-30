"""Best-effort immediate dispatch after commit. Beat re-dispatches anything missed (outbox is durable)."""
from __future__ import annotations

import logging

from app.core.config import get_settings

log = logging.getLogger("app.dispatch")


def kick_dispatch() -> None:
    if not get_settings().redis_url:
        return
    try:
        from app.workers.tasks import dispatch_outbox

        dispatch_outbox.apply_async(retry=False)
    except Exception:
        log.warning("could not kick outbox dispatch; beat will pick it up")
