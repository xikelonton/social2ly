"""Generic JSON API adapter for an owner-provided voucher API.

config_json example (no secrets; secret_ref names an env var / secret file entry):
{
  "endpoint": "https://2ly.vn/api/vouchers",
  "items_path": "data", "next_cursor_path": "meta.next_cursor", "cursor_param": "cursor",
  "field_map": {"external_id": "id", "brand_slug": "brand.slug"},
  "secret_ref": "SOURCE_API_2LY", "auth_header": "Authorization", "auth_scheme": "Bearer"
}
"""
from __future__ import annotations

from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from app.connectors.sources.base import AdapterConfigError, FetchResult, MappingNormalizer, _get_path
from app.core.config import get_settings
from app.core.netguard import FetchError, safe_get
from app.core.secrets import resolve_secret


class JsonApiAdapter(MappingNormalizer):
    name = "json_api"

    def __init__(self, config: dict[str, Any], allowed_hosts: set[str], http_client=None):
        super().__init__(config.get("field_map"))
        self.endpoint = config.get("endpoint")
        if not self.endpoint:
            raise AdapterConfigError("json_api cần cấu hình endpoint")
        self.items_path = config.get("items_path", "items")
        self.next_cursor_path = config.get("next_cursor_path", "next_cursor")
        self.cursor_param = config.get("cursor_param", "cursor")
        self.allowed_hosts = allowed_hosts
        self.secret_ref = config.get("secret_ref")
        self.auth_header = config.get("auth_header", "Authorization")
        self.auth_scheme = config.get("auth_scheme", "Bearer")
        self.http_client = http_client

    def _headers(self) -> dict[str, str]:
        headers = {"Accept": "application/json", "User-Agent": "2ly-marketing-hub/0.2"}
        if self.secret_ref:
            secret = resolve_secret(self.secret_ref)
            if not secret:
                raise AdapterConfigError(f"Chưa cấu hình secret {self.secret_ref}")
            headers[self.auth_header] = f"{self.auth_scheme} {secret}".strip()
        return headers

    def _url(self, cursor: str | None) -> str:
        if not cursor:
            return self.endpoint
        p = urlsplit(self.endpoint)
        q = parse_qsl(p.query, keep_blank_values=True) + [(self.cursor_param, cursor)]
        return urlunsplit((p.scheme, p.netloc, p.path, urlencode(q), ""))

    def fetch(self, cursor: str | None) -> FetchResult:
        s = get_settings()
        resp = safe_get(
            self._url(cursor), self.allowed_hosts, headers=self._headers(),
            timeout=s.source_fetch_timeout_seconds, max_bytes=s.source_fetch_max_bytes, client=self.http_client,
        )
        try:
            data = resp.json()
        except ValueError as e:
            raise FetchError("Phản hồi nguồn không phải JSON") from e
        items = _get_path(data, self.items_path)
        if not isinstance(items, list):
            raise FetchError("Phản hồi nguồn thiếu danh sách ưu đãi")
        nxt = _get_path(data, self.next_cursor_path)
        return FetchResult([i for i in items if isinstance(i, dict)], str(nxt) if nxt else None)
