"""Secret references: DB stores only a name; value comes from a secret file or env var.

Lookup order for ref NAME: file $SECRETS_DIR/NAME (default /run/secrets), then env var NAME.
Names are restricted to [A-Z0-9_] to prevent path traversal.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

_NAME = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")


def valid_ref(name: str | None) -> bool:
    return bool(name and _NAME.match(name))


def resolve_secret(name: str) -> str | None:
    if not valid_ref(name):
        return None
    base = Path(os.environ.get("SECRETS_DIR", "/run/secrets"))
    f = base / name
    try:
        if f.is_file():
            return f.read_text(encoding="utf-8").strip() or None
    except OSError:
        pass
    return os.environ.get(name) or None
