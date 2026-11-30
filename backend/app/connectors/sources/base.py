"""Source adapter interface (spec §8): fetch(cursor) -> raw list + next_cursor; normalize(raw) -> offer;
validate(offer) -> issues. Adapters never verify vouchers; a human must verify with evidence."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

from app.core.timeutil import parse_aware


@dataclass
class FetchResult:
    items: list[dict[str, Any]]
    next_cursor: str | None = None


@dataclass
class NormalizedOffer:
    external_id: str
    title: str
    brand_slug: str | None = None
    description: str = ""
    conditions: str = ""
    source_url: str | None = None
    landing_url: str | None = None
    starts_at: datetime | None = None
    expires_at: datetime | None = None
    commission_amount: Decimal | None = None
    currency: str = "VND"
    issues: list[str] = field(default_factory=list)
    affiliate_url: str | None = None
    source_provider: str | None = None


class SourceAdapter(Protocol):
    name: str

    def fetch(self, cursor: str | None) -> FetchResult: ...

    def normalize(self, raw: dict[str, Any]) -> NormalizedOffer: ...

    def validate(self, offer: NormalizedOffer) -> list[str]: ...


class AdapterConfigError(Exception):
    pass


def _get_path(obj: Any, path: str | None) -> Any:
    if not path:
        return obj
    cur = obj
    for part in path.split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        else:
            return None
    return cur


def _text(value: Any, limit: int) -> str:
    if value is None:
        return ""
    return str(value).strip()[:limit]


class MappingNormalizer:
    """Shared normalize/validate driven by a field_map: {target_field: "source.path"}."""

    DEFAULT_MAP = {
        "external_id": "id", "title": "title", "brand_slug": "brand", "description": "description",
        "conditions": "conditions", "source_url": "source_url", "landing_url": "landing_url",
        "starts_at": "starts_at", "expires_at": "expires_at", "commission_amount": "commission_amount",
        "currency": "currency",
    }

    def __init__(self, field_map: dict[str, str] | None = None):
        self.field_map = {**self.DEFAULT_MAP, **(field_map or {})}

    def normalize(self, raw: dict[str, Any]) -> NormalizedOffer:
        g = lambda k: _get_path(raw, self.field_map.get(k))  # noqa: E731
        issues: list[str] = []

        def dt(key: str) -> datetime | None:
            v = g(key)
            if v in (None, ""):
                return None
            try:
                return parse_aware(str(v))
            except ValueError:
                issues.append(f"{key}_invalid")
                return None

        amount = g("commission_amount")
        commission = None
        if amount not in (None, ""):
            try:
                commission = Decimal(str(amount)).quantize(Decimal("0.01"))
            except (InvalidOperation, ValueError):
                issues.append("commission_amount_invalid")
        brand = g("brand_slug")
        return NormalizedOffer(
            external_id=_text(g("external_id"), 128),
            title=_text(g("title"), 255),
            brand_slug=_text(brand, 64).lower() or None,
            description=_text(g("description"), 5000),
            conditions=_text(g("conditions"), 5000),
            source_url=_text(g("source_url"), 1000) or None,
            landing_url=_text(g("landing_url"), 1000) or None,
            starts_at=dt("starts_at"),
            expires_at=dt("expires_at"),
            commission_amount=commission,
            currency=(_text(g("currency"), 3).upper() or "VND"),
            issues=issues,
        )

    def validate(self, offer: NormalizedOffer) -> list[str]:
        issues = list(offer.issues)
        if not offer.external_id:
            issues.append("external_id_missing")
        if not offer.title:
            issues.append("title_missing")
        if not offer.brand_slug:
            issues.append("brand_missing")
        if not offer.expires_at:
            issues.append("expires_at_missing")
        if not offer.source_url:
            issues.append("source_url_missing")
        if offer.starts_at and offer.expires_at and offer.starts_at >= offer.expires_at:
            issues.append("invalid_range")
        return issues
