"""Publishing providers (spec §10.2): validate_credentials, publish(post), lookup(external_id).

Rules: official APIs only; tokens from encrypted DB credential or secret_ref; never logged; results are
classified so the publisher never blind-retries something that may already be published.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from app.core.config import get_settings
from app.core.crypto import decrypt
from app.core.netguard import EgressBlocked, SendError, send_once
from app.core.secrets import resolve_secret
from app.models import Destination

# outcome: published | rate_limited | transient (definitely not published) | auth_error | permanent | unknown
SAFE_RETRY = ("rate_limited", "transient")
TG_HOSTS = {"api.telegram.org"}
FB_HOSTS = {"graph.facebook.com"}
TG_CAPTION_MAX = 1024


@dataclass
class PublishRequest:
    post_id: int
    body: str
    link_url: str
    media_path: Path | None = None


@dataclass
class PublishResult:
    outcome: str
    external_id: str | None = None
    permalink: str | None = None
    provider_code: str | None = None
    sanitized_error: str | None = None
    retry_after: int | None = None


def _sanitize(msg: str, *secrets: str | None) -> str:
    for s in secrets:
        if s:
            msg = msg.replace(s, "***")
    return re.sub(r"bot\d+:[A-Za-z0-9_-]+", "bot***", msg)[:500]


def resolve_credential(dest: Destination) -> str | None:
    if dest.encrypted_credential:
        val = decrypt(dest.encrypted_credential)
        if val:
            return val
    if dest.secret_ref:
        return resolve_secret(dest.secret_ref)
    return None


def _classify_http(status: int, headers: dict, code: str | None, message: str, token: str | None) -> PublishResult:
    if status == 429:
        ra = headers.get("retry-after") or headers.get("Retry-After")
        return PublishResult("rate_limited", provider_code=code or "429", retry_after=int(ra) if ra and str(ra).isdigit() else None,
                             sanitized_error=_sanitize(message, token))
    if status in (401, 403):
        return PublishResult("auth_error", provider_code=code or str(status), sanitized_error=_sanitize(message, token))
    if status >= 500:
        # The provider may have processed the request before failing → do not retry automatically.
        return PublishResult("unknown", provider_code=code or str(status), sanitized_error=_sanitize(message, token))
    return PublishResult("permanent", provider_code=code or str(status), sanitized_error=_sanitize(message, token))


def _send(method, url, hosts, token, **kw) -> PublishResult | object:
    try:
        return send_once(method, url, hosts, **kw)
    except EgressBlocked as e:
        return PublishResult("permanent", provider_code="egress_blocked", sanitized_error=str(e))
    except SendError as e:
        return PublishResult("transient" if e.phase == "connect" else "unknown", provider_code=e.phase,
                             sanitized_error=_sanitize(str(e), token))


class TelegramProvider:
    name = "telegram"

    def __init__(self, dest: Destination, http_client=None):
        self.dest, self.client = dest, http_client
        self.token = resolve_credential(dest)
        self.chat_id = f"@{dest.external_id}"

    def _url(self, method: str) -> str:
        return f"https://api.telegram.org/bot{self.token}/{method}"

    def validate_credentials(self) -> PublishResult:
        if not self.token:
            return PublishResult("auth_error", provider_code="missing_token", sanitized_error="Chưa cấu hình bot token")
        r = _send("GET", self._url("getChat") + f"?chat_id={self.chat_id}", TG_HOSTS, self.token, client=self.client)
        if isinstance(r, PublishResult):
            return r
        data = r.json() or {}
        if r.status == 200 and data.get("ok"):
            return PublishResult("published", provider_code="ok")
        return _classify_http(r.status, r.headers, str(data.get("error_code") or r.status), str(data.get("description", "")), self.token)

    def publish(self, req: PublishRequest) -> PublishResult:
        if not self.token:
            return PublishResult("auth_error", provider_code="missing_token", sanitized_error="Chưa cấu hình bot token")
        if req.media_path and len(req.body) <= TG_CAPTION_MAX and req.media_path.is_file():
            with req.media_path.open("rb") as fh:
                r = _send("POST", self._url("sendPhoto"), TG_HOSTS, self.token, client=self.client,
                          data={"chat_id": self.chat_id, "caption": req.body}, files={"photo": ("banner.png", fh, "image/png")})
        else:
            r = _send("POST", self._url("sendMessage"), TG_HOSTS, self.token, client=self.client,
                      json={"chat_id": self.chat_id, "text": req.body, "disable_web_page_preview": False})
        if isinstance(r, PublishResult):
            return r
        data = r.json() or {}
        if r.status == 200 and data.get("ok"):
            mid = str((data.get("result") or {}).get("message_id", ""))
            return PublishResult("published", external_id=mid or None, provider_code="ok",
                                 permalink=f"https://t.me/{self.dest.external_id}/{mid}" if mid else None)
        if r.status == 429:
            ra = (data.get("parameters") or {}).get("retry_after")
            return PublishResult("rate_limited", provider_code="429", retry_after=int(ra) if ra else None,
                                 sanitized_error=_sanitize(str(data.get("description", "")), self.token))
        return _classify_http(r.status, r.headers, str(data.get("error_code") or r.status), str(data.get("description", "")), self.token)

    def lookup(self, external_id: str) -> PublishResult | None:
        return None  # Bot API has no "get message" for channels; reconcile manually via permalink.


class FacebookPageProvider:
    """Graph API Page publishing. Requires a Page access token with the permissions granted via App Review.
    The Graph version is configurable (META_GRAPH_VERSION) and must be verified before enabling live mode."""

    name = "facebook_page"

    def __init__(self, dest: Destination, http_client=None):
        self.dest, self.client = dest, http_client
        self.token = resolve_credential(dest)
        self.base = f"https://graph.facebook.com/{get_settings().meta_graph_version}"

    def _err(self, r) -> PublishResult:
        data = r.json() or {}
        err = data.get("error") or {}
        code = str(err.get("code") or r.status)
        # Graph: code 4/17/32/613 = rate limiting; 190 = invalid/expired token; 10/200 = permission.
        if code in ("4", "17", "32", "613"):
            return PublishResult("rate_limited", provider_code=code, sanitized_error=_sanitize(str(err.get("message", "")), self.token))
        if code in ("190", "10", "200") or r.status in (401, 403):
            return PublishResult("auth_error", provider_code=code, sanitized_error=_sanitize(str(err.get("message", "")), self.token))
        return _classify_http(r.status, r.headers, code, str(err.get("message", "")), self.token)

    def validate_credentials(self) -> PublishResult:
        if not self.token:
            return PublishResult("auth_error", provider_code="missing_token", sanitized_error="Chưa cấu hình Page token")
        r = _send("GET", f"{self.base}/{self.dest.external_id}?fields=id,name", FB_HOSTS, self.token, client=self.client,
                  headers={"Authorization": f"Bearer {self.token}"})
        if isinstance(r, PublishResult):
            return r
        return PublishResult("published", provider_code="ok") if r.status == 200 else self._err(r)

    def publish(self, req: PublishRequest) -> PublishResult:
        if not self.token:
            return PublishResult("auth_error", provider_code="missing_token", sanitized_error="Chưa cấu hình Page token")
        auth = {"Authorization": f"Bearer {self.token}"}
        if req.media_path and req.media_path.is_file():
            with req.media_path.open("rb") as fh:
                r = _send("POST", f"{self.base}/{self.dest.external_id}/photos", FB_HOSTS, self.token, client=self.client,
                          headers=auth, data={"caption": req.body, "published": "true"},
                          files={"source": ("banner.png", fh, "image/png")})
        else:
            r = _send("POST", f"{self.base}/{self.dest.external_id}/feed", FB_HOSTS, self.token, client=self.client,
                      headers=auth, data={"message": req.body, "link": req.link_url})
        if isinstance(r, PublishResult):
            return r
        if r.status == 200:
            data = r.json() or {}
            ext = str(data.get("post_id") or data.get("id") or "")
            return PublishResult("published", external_id=ext or None, provider_code="ok",
                                 permalink=f"https://www.facebook.com/{ext}" if ext else None)
        return self._err(r)

    def lookup(self, external_id: str) -> PublishResult | None:
        if not self.token:
            return None
        r = _send("GET", f"{self.base}/{external_id}?fields=id,permalink_url", FB_HOSTS, self.token, client=self.client,
                  headers={"Authorization": f"Bearer {self.token}"})
        if isinstance(r, PublishResult) or r.status != 200:
            return None
        data = r.json() or {}
        return PublishResult("published", external_id=str(data.get("id")), permalink=data.get("permalink_url"))


class MockProvider:
    """Deterministic fake for tests/staging. Behaviour per destination via MOCK_BEHAVIOURS[destination_id]."""

    name = "mock"
    BEHAVIOURS: dict[int, list[PublishResult]] = {}
    CALLS: list[int] = []

    def __init__(self, dest: Destination, http_client=None):
        self.dest = dest

    def validate_credentials(self) -> PublishResult:
        return PublishResult("published", provider_code="mock")

    def publish(self, req: PublishRequest) -> PublishResult:
        MockProvider.CALLS.append(req.post_id)
        queue = MockProvider.BEHAVIOURS.get(self.dest.id)
        if queue:
            return queue.pop(0)
        return PublishResult("published", external_id=f"mock-{req.post_id}", provider_code="mock",
                             permalink=f"https://example.invalid/mock/{req.post_id}")

    def lookup(self, external_id: str) -> PublishResult | None:
        return None


class ProviderUnavailable(Exception):
    pass


def get_provider(dest: Destination, http_client=None):
    mode = get_settings().publish_mode
    if mode == "off":
        raise ProviderUnavailable("PUBLISH_MODE=off")
    if mode == "mock":
        if get_settings().is_production:
            raise ProviderUnavailable("Mock provider bị cấm trong production")
        return MockProvider(dest)
    if dest.channel == "telegram_channel":
        return TelegramProvider(dest, http_client)
    if dest.channel == "facebook_page":
        return FacebookPageProvider(dest, http_client)
    raise ProviderUnavailable("Kênh này chỉ đăng thủ công")
