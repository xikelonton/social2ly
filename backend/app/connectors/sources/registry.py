from __future__ import annotations

from app.connectors.sources.accesstrade import AccessTradeAdapter
from app.connectors.sources.base import AdapterConfigError, SourceAdapter
from app.connectors.sources.json_api import JsonApiAdapter
from app.connectors.sources.mock import MockAdapter
from app.core.config import get_settings
from app.models import Website


def get_adapter(website: Website, http_client=None) -> SourceAdapter:
    cfg = website.config_json or {}
    if website.adapter_type == "json_api":
        return JsonApiAdapter(cfg, website.allowed_hosts, http_client=http_client)
    if website.adapter_type == "accesstrade":
        return AccessTradeAdapter(cfg, website.allowed_hosts, http_client=http_client)
    if website.adapter_type == "mock":
        if get_settings().is_production:
            raise AdapterConfigError("Mock adapter bị cấm trong production")
        return MockAdapter(cfg)
    raise AdapterConfigError(f"Adapter '{website.adapter_type}' không hỗ trợ đồng bộ tự động (dùng nhập tay/CSV)")
