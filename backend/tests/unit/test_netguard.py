import socket

import httpx
import pytest

from app.core import netguard
from app.core.netguard import EgressBlocked, FetchError, check_url, is_url_allowed, safe_get

ALLOWED = {"2ly.vn", "www.2ly.vn"}


@pytest.fixture
def public_dns(monkeypatch):
    def fake(host, port, proto=0):
        table = {"2ly.vn": "104.21.1.1", "www.2ly.vn": "104.21.1.2", "evil-internal.2ly.vn": "10.0.0.5"}
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (table.get(host, "93.184.216.34"), port))]

    monkeypatch.setattr(netguard.socket, "getaddrinfo", fake)


@pytest.mark.parametrize("url", [
    "http://2ly.vn/x",                    # not https
    "https://evil.com/x",                 # not allowlisted
    "https://user:pw@2ly.vn/",            # userinfo
    "https://2ly.vn:8443/",               # port
    "https://127.0.0.1/",                 # ip literal
    "https://2ly.vn.evil.com/",           # suffix trick
    "javascript:alert(1)",
    "file:///etc/passwd",
])
def test_blocked_urls(url, public_dns):
    with pytest.raises(EgressBlocked):
        check_url(url, ALLOWED)


def test_allowed_url(public_dns):
    assert check_url("https://WWW.2ly.vn./vouchers?x=1", ALLOWED) == "www.2ly.vn"


def test_private_ip_resolution_blocked(public_dns):
    with pytest.raises(EgressBlocked, match="nội bộ"):
        check_url("https://evil-internal.2ly.vn/", ALLOWED | {"evil-internal.2ly.vn"})


def test_static_check_no_dns():
    assert is_url_allowed("https://2ly.vn/a", ALLOWED)
    assert not is_url_allowed("https://2ly.vn@evil.com/", ALLOWED)


def _client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)


def test_redirect_to_disallowed_host_blocked(public_dns):
    def handler(req):
        return httpx.Response(302, headers={"location": "https://evil.com/steal"})

    with pytest.raises(EgressBlocked):
        safe_get("https://2ly.vn/api", ALLOWED, client=_client(handler))


def test_credentials_not_forwarded_cross_host(public_dns):
    seen = {}

    def handler(req):
        seen.setdefault(req.url.host, dict(req.headers))
        if req.url.host == "2ly.vn":
            return httpx.Response(302, headers={"location": "https://www.2ly.vn/api"})
        return httpx.Response(200, json={"items": []})

    safe_get("https://2ly.vn/api", ALLOWED, headers={"Authorization": "Bearer s3cret"}, client=_client(handler))
    assert seen["2ly.vn"]["authorization"] == "Bearer s3cret"
    assert "authorization" not in seen["www.2ly.vn"]


def test_429_respects_retry_after_and_is_bounded(public_dns):
    calls, sleeps = [], []

    def handler(req):
        calls.append(1)
        return httpx.Response(429, headers={"retry-after": "7"})

    with pytest.raises(FetchError) as ei:
        safe_get("https://2ly.vn/api", ALLOWED, client=_client(handler), retries=2, sleep=sleeps.append)
    assert ei.value.status == 429
    assert len(calls) == 3 and sleeps == [7.0, 7.0]


def test_4xx_not_retried(public_dns):
    calls = []

    def handler(req):
        calls.append(1)
        return httpx.Response(403)

    with pytest.raises(FetchError):
        safe_get("https://2ly.vn/api", ALLOWED, client=_client(handler), sleep=lambda s: None)
    assert len(calls) == 1


def test_size_limit(public_dns):
    def handler(req):
        return httpx.Response(200, content=b"x" * 2000)

    with pytest.raises(FetchError, match="kích thước"):
        safe_get("https://2ly.vn/api", ALLOWED, client=_client(handler), max_bytes=1000)
