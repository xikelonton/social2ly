"""SSRF / egress guard for every outbound fetch (spec §8, §13).

Rules: HTTPS only, host must be in an explicit allowlist, no userinfo, default port,
every resolved IP must be public, redirects are followed manually and re-validated,
credentials are only sent to the original host, bounded size/time/retries.
"""
from __future__ import annotations

import ipaddress
import logging
import socket
import time
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import httpx

log = logging.getLogger("app.netguard")


class EgressBlocked(Exception):
    pass


class FetchError(Exception):
    def __init__(self, message: str, status: int | None = None, transient: bool = False):
        super().__init__(message)
        self.status = status
        self.transient = transient


def normalize_host(host: str | None) -> str:
    return (host or "").strip().lower().rstrip(".")


def check_url(url: str, allowed_hosts: set[str], resolve: bool = True) -> str:
    """Validate URL against policy. Returns normalized host. Raises EgressBlocked."""
    try:
        parts = urlsplit(url)
    except ValueError as e:
        raise EgressBlocked("URL không hợp lệ") from e
    if parts.scheme != "https":
        raise EgressBlocked("Chỉ cho phép HTTPS")
    if parts.username or parts.password or "@" in parts.netloc:
        raise EgressBlocked("URL không được chứa thông tin đăng nhập")
    host = normalize_host(parts.hostname)
    if not host:
        raise EgressBlocked("URL thiếu host")
    try:
        port = parts.port
    except ValueError as e:
        raise EgressBlocked("Port không hợp lệ") from e
    if port not in (None, 443):
        raise EgressBlocked("Chỉ cho phép port 443")
    if host not in {normalize_host(h) for h in allowed_hosts}:
        raise EgressBlocked(f"Host {host} không nằm trong allowlist")
    _reject_ip_literal(host)
    if resolve:
        _check_resolved(host)
    return host


def _reject_ip_literal(host: str) -> None:
    try:
        ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        return
    raise EgressBlocked("Không cho phép địa chỉ IP trực tiếp")


def _check_resolved(host: str) -> None:
    try:
        infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror as e:
        raise EgressBlocked(f"Không phân giải được host {host}") from e
    if not infos:
        raise EgressBlocked("Không phân giải được host")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global or ip.is_multicast or ip.is_reserved:
            raise EgressBlocked("Host trỏ tới địa chỉ mạng nội bộ/không công khai")


def is_url_allowed(url: str, allowed_hosts: set[str]) -> bool:
    """Static check (no DNS) used for validating stored landing/source URLs."""
    try:
        check_url(url, allowed_hosts, resolve=False)
        return True
    except EgressBlocked:
        return False


@dataclass
class FetchResponse:
    status: int
    url: str
    body: bytes
    headers: dict[str, str]

    def json(self):
        import json

        return json.loads(self.body.decode("utf-8"))


def safe_get(
    url: str,
    allowed_hosts: set[str],
    *,
    headers: dict[str, str] | None = None,
    timeout: float = 10.0,
    max_redirects: int = 3,
    max_bytes: int = 5_000_000,
    retries: int = 2,
    max_retry_after: float = 30.0,
    client: httpx.Client | None = None,
    sleep=time.sleep,
) -> FetchResponse:
    origin_host = check_url(url, allowed_hosts)
    attempt = 0
    while True:
        try:
            return _get_following(url, origin_host, allowed_hosts, headers or {}, timeout, max_redirects, max_bytes, client)
        except FetchError as e:
            if not e.transient or attempt >= retries:
                raise
            attempt += 1
            delay = min(2 ** attempt, max_retry_after)
            retry_after = getattr(e, "retry_after", None)
            if retry_after is not None:
                delay = min(max(retry_after, 0), max_retry_after)
            log.info("transient fetch error, retry %s in %.1fs", attempt, delay)
            sleep(delay)


def _get_following(url, origin_host, allowed_hosts, headers, timeout, max_redirects, max_bytes, client):
    own = client is None
    client = client or httpx.Client(timeout=timeout, follow_redirects=False, trust_env=False)
    try:
        current = url
        for _ in range(max_redirects + 1):
            host = check_url(current, allowed_hosts)
            send_headers = dict(headers) if host == origin_host else {
                k: v for k, v in headers.items() if k.lower() not in {"authorization", "cookie", "x-api-key"}
            }
            try:
                with client.stream("GET", current, headers=send_headers) as resp:
                    if resp.status_code in (301, 302, 303, 307, 308):
                        loc = resp.headers.get("location")
                        if not loc:
                            raise FetchError("Redirect thiếu Location", resp.status_code)
                        current = urljoin(current, loc)
                        continue
                    if resp.status_code == 429 or resp.status_code >= 500:
                        err = FetchError(f"HTTP {resp.status_code}", resp.status_code, transient=True)
                        ra = resp.headers.get("retry-after")
                        if ra and ra.isdigit():
                            err.retry_after = float(ra)  # type: ignore[attr-defined]
                        raise err
                    if resp.status_code >= 400:
                        raise FetchError(f"HTTP {resp.status_code}", resp.status_code)
                    chunks, size = [], 0
                    for chunk in resp.iter_bytes():
                        size += len(chunk)
                        if size > max_bytes:
                            raise FetchError("Phản hồi vượt giới hạn kích thước")
                        chunks.append(chunk)
                    return FetchResponse(resp.status_code, current, b"".join(chunks), dict(resp.headers))
            except httpx.TimeoutException as e:
                raise FetchError("Timeout khi gọi nguồn", transient=True) from e
            except httpx.TransportError as e:
                raise FetchError("Lỗi kết nối nguồn", transient=True) from e
        raise FetchError("Quá nhiều redirect")
    finally:
        if own:
            client.close()


@dataclass
class SendResult:
    status: int
    headers: dict[str, str]
    body: bytes

    def json(self):
        import json

        try:
            return json.loads(self.body.decode("utf-8"))
        except ValueError:
            return None


class SendError(Exception):
    """phase='connect' ⇒ request never reached the server (safe to retry);
    phase='unknown' ⇒ it may have been processed (timeout after send, broken connection) — never blind-retry."""

    def __init__(self, message: str, phase: str):
        super().__init__(message)
        self.phase = phase


def send_once(method: str, url: str, allowed_hosts: set[str], *, json=None, data=None, files=None,
              headers: dict[str, str] | None = None, timeout: float = 15.0, max_bytes: int = 2_000_000,
              client: httpx.Client | None = None) -> SendResult:
    """Single outbound call for providers: egress-checked, no redirects, no retries (caller decides)."""
    check_url(url, allowed_hosts)
    own = client is None
    client = client or httpx.Client(timeout=timeout, follow_redirects=False, trust_env=False)
    try:
        resp = client.request(method, url, json=json, data=data, files=files, headers=headers or {})
        body = resp.content[:max_bytes]
        return SendResult(resp.status_code, dict(resp.headers), body)
    except (httpx.ConnectError, httpx.ConnectTimeout) as e:
        raise SendError("Không kết nối được tới provider", "connect") from e
    except httpx.TimeoutException as e:
        raise SendError("Timeout sau khi gửi yêu cầu — không rõ kết quả", "unknown") from e
    except httpx.TransportError as e:
        raise SendError("Lỗi kết nối giữa chừng — không rõ kết quả", "unknown") from e
    finally:
        if own:
            client.close()
