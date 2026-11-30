"""Mock adapter for tests/demo/staging only. Refused in production by the registry."""
from __future__ import annotations

from typing import Any

from app.connectors.sources.base import FetchResult, MappingNormalizer
from app.core.netguard import FetchError


class MockAdapter(MappingNormalizer):
    name = "mock"

    def __init__(self, config: dict[str, Any]):
        super().__init__(config.get("field_map"))
        self.pages: list[list[dict]] = config.get("mock_pages") or [config.get("mock_items") or []]
        self.fail = config.get("mock_fail")

    def fetch(self, cursor: str | None) -> FetchResult:
        if self.fail:
            raise FetchError(str(self.fail), transient=True)
        idx = int(cursor or 0)
        items = self.pages[idx] if idx < len(self.pages) else []
        nxt = str(idx + 1) if idx + 1 < len(self.pages) else None
        return FetchResult(list(items), nxt)
