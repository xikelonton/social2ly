"""AccessTrade publisher API adapter (read-only) — GET /v1/offers_informations.

Docs: https://developers.accesstrade.vn/api-accesstrade-tai-lieu-tich-hop/get-promotional-information
Auth: `Authorization: Token <access_key>` (key via secret_ref, never stored in DB).

website.config_json example:
{
  "secret_ref": "ACCESSTRADE_API_KEY",
  "merchants": ["highlandscoffee"],                 # optional server-side filter (one request per merchant)
  "merchant_map": {"highlandscoffee": "highlands"},  # AccessTrade merchant -> our brand slug (required)
  "landing_url_template": "https://2ly.vn/{brand_slug}",
  "source_hosts": ["www.highlandscoffee.com.vn"],
  "affiliate_hosts": ["go.isclix.com"],
  "only_with_coupon": false, "page_limit": 50
}
Dates in the API are date-only with no timezone; we interpret them in Asia/Ho_Chi_Minh
(start 00:00:00, end 23:59:59) — documented assumption D14. Synced vouchers are never auto-verified.
"""
from __future__ import annotations

import re
from datetime import date, datetime, time
from typing import Any
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from app.connectors.sources.base import AdapterConfigError, FetchResult, NormalizedOffer
from app.core.config import get_settings
from app.core.netguard import FetchError, safe_get
from app.core.secrets import resolve_secret
from app.core.timeutil import parse_aware

BASE = "https://api.accesstrade.vn/v1/offers_informations"
API_HOSTS = {"api.accesstrade.vn"}
VN = ZoneInfo("Asia/Ho_Chi_Minh")
_TAGS = re.compile(r"<[^>]+>")


def _vn_date(value: Any, end: bool) -> datetime | None:
    if not value:
        return None
    s = str(value).strip()
    try:
        if len(s) == 10:
            d = date.fromisoformat(s)
            return datetime.combine(d, time(23, 59, 59) if end else time(0, 0), tzinfo=VN)
        if "+" in s[10:] or s.endswith("Z"):
            return parse_aware(s)
        return datetime.fromisoformat(s).replace(tzinfo=VN)
    except ValueError:
        return None


def _clean(text: Any, limit: int) -> str:
    """Treat provider text as untrusted data: strip markup, collapse whitespace."""
    s = _TAGS.sub(" ", str(text or ""))
    s = re.sub(r"[ \t\r\f\v]+", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()[:limit]


class AccessTradeAdapter:
    name = "accesstrade"

    def __init__(self, config: dict[str, Any], landing_hosts: set[str], http_client=None):
        self.cfg = config
        self.secret_ref = config.get("secret_ref") or "ACCESSTRADE_API_KEY"
        self.merchants: list[str] = [m for m in (config.get("merchants") or []) if isinstance(m, str)]
        self.merchant_map: dict[str, str] = {str(k).lower(): str(v).lower() for k, v in
                                             (config.get("merchant_map") or {}).items()}
        if not self.merchant_map:
            raise AdapterConfigError("accesstrade cần config_json.merchant_map (merchant → brand slug)")
        self.landing_tpl: str | None = config.get("landing_url_template")
        self.limit = max(1, min(int(config.get("page_limit") or 50), 100))
        self.only_coupon = bool(config.get("only_with_coupon"))
        self.http_client = http_client
        self.landing_hosts = landing_hosts

    def _headers(self) -> dict[str, str]:
        key = resolve_secret(self.secret_ref)
        if not key:
            raise AdapterConfigError(f"Chưa cấu hình secret {self.secret_ref}")
        return {"Authorization": f"Token {key}", "Accept": "application/json", "Content-Type": "application/json"}

    # cursor format: "<merchant_index>:<page>"
    def fetch(self, cursor: str | None) -> FetchResult:
        mi, page = (0, 1)
        if cursor:
            a, b = cursor.split(":", 1)
            mi, page = int(a), int(b)
        params: dict[str, Any] = {"status": 1, "limit": self.limit, "page": page}
        if self.only_coupon:
            params["coupon"] = 1
        merchants = self.merchants or [None]
        if merchants[mi]:
            params["merchant"] = merchants[mi]
        s = get_settings()
        resp = safe_get(f"{BASE}?{urlencode(params)}", API_HOSTS, headers=self._headers(),
                        timeout=s.source_fetch_timeout_seconds, max_bytes=s.source_fetch_max_bytes,
                        client=self.http_client)
        try:
            data = resp.json()
        except ValueError as e:
            raise FetchError("AccessTrade trả về dữ liệu không phải JSON") from e
        if isinstance(data, dict) and data.get("success") is False:
            raise FetchError(f"AccessTrade lỗi: {str(data.get('message'))[:200]}")
        items = data.get("data") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise FetchError("AccessTrade: phản hồi thiếu 'data'")
        items = [i for i in items if isinstance(i, dict)]
        if len(items) >= self.limit:
            nxt = f"{mi}:{page + 1}"
        elif mi + 1 < len(merchants):
            nxt = f"{mi + 1}:1"
        else:
            nxt = None
        return FetchResult(items, nxt)

    def normalize(self, raw: dict[str, Any]) -> NormalizedOffer:
        merchant = str(raw.get("merchant") or "").lower()
        brand = self.merchant_map.get(merchant)
        coupons = raw.get("coupons") or []
        codes = []
        for c in coupons if isinstance(coupons, list) else []:
            if isinstance(c, dict):
                code = c.get("coupon_code") or c.get("code")
                if code:
                    codes.append(str(code))
            elif isinstance(c, str):
                codes.append(c)
        content = _clean(raw.get("content"), 4000)
        conditions = content
        if codes:
            conditions = (f"Mã: {', '.join(codes[:5])}\n" + content).strip()
        landing = None
        if self.landing_tpl and brand:
            landing = self.landing_tpl.replace("{brand_slug}", brand).replace("{merchant}", merchant)
        issues: list[str] = []
        starts = _vn_date(raw.get("start_time"), end=False)
        ends = _vn_date(raw.get("end_time"), end=True)
        if raw.get("end_time") and ends is None:
            issues.append("expires_at_invalid")
        return NormalizedOffer(
            external_id=f"at-{str(raw.get('id') or '').strip()}"[:128] if raw.get("id") else "",
            title=_clean(raw.get("name"), 255),
            brand_slug=brand,
            description=content[:2000],
            conditions=conditions,
            source_url=(str(raw.get("link")).strip() or None) if raw.get("link") else None,
            landing_url=landing,
            starts_at=starts,
            expires_at=ends,
            currency="VND",
            issues=issues,
            affiliate_url=(str(raw.get("aff_link")).strip() or None) if raw.get("aff_link") else None,
            source_provider="accesstrade",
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
        if not offer.landing_url:
            issues.append("landing_url_missing")
        if offer.starts_at and offer.expires_at and offer.starts_at >= offer.expires_at:
            issues.append("invalid_range")
        return issues
