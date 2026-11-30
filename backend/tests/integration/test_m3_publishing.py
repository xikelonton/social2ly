"""M3: automatic publishing via outbox/worker with mock & real-provider adapters (HTTP mocked)."""
import socket
from datetime import timedelta

import httpx
import pytest
from sqlalchemy import select

from app.connectors import providers as prov
from app.connectors.providers import FacebookPageProvider, MockProvider, PublishRequest, PublishResult, TelegramProvider
from app.core import config, netguard
from app.core.db import SessionLocal, utcnow
from app.models import AuditLog, Destination, Job, Notification, OutboxEvent, Post, PublishAttempt, Website
from app.services import jobs, publisher
from app.services import posts as psvc
from app.services import vouchers as vsvc
from tests.conftest import iso


@pytest.fixture
def mock_mode(monkeypatch):
    monkeypatch.setattr(config.get_settings(), "publish_mode", "mock")
    MockProvider.BEHAVIOURS.clear()
    MockProvider.CALLS.clear()
    yield
    MockProvider.BEHAVIOURS.clear()


@pytest.fixture
def page_world(client, auth, db, sites, brand, users):
    now = utcnow()
    w = db.get(Website, sites["2ly.vn"].id)
    v = vsvc.create_voucher(db, w, brand, vsvc.VoucherInput(
        brand_id=brand.id, title="Mua 2 ly giảm 20%", external_id="p1", conditions="Đơn từ 2 ly",
        source_url="https://2ly.vn/s", landing_url="https://2ly.vn/hl", starts_at=now - timedelta(hours=1),
        expires_at=now + timedelta(days=5)), users["editor"].id)
    vsvc.verify_voucher(db, v, w, users["reviewer"].id, "evidence")
    db.commit()
    op, ed, rv = auth("operator"), auth("editor"), auth("reviewer")
    d = client.post("/api/v1/destinations", headers=op, json={
        "channel": "facebook_page", "name": "2ly Page", "url": "https://www.facebook.com/2lyvoucher",
        "rules_text": "Page của mình", "max_posts_per_window": 5, "window_minutes": 60}).json()
    d = client.post(f"/api/v1/destinations/{d['id']}/verify", headers=op,
                    json={"version": d["version"], "allows_affiliate": True, "evidence_ref": "own page"}).json()
    c = client.post("/api/v1/campaigns", headers=ed, json={"name": "c", "slug": "c-page", "start_at": iso(now - timedelta(hours=1)),
                                                          "end_at": iso(now + timedelta(days=10))}).json()
    client.patch(f"/api/v1/campaigns/{c['id']}", headers=ed, json={"version": c["version"], "status": "active"})
    pid = client.post(f"/api/v1/campaigns/{c['id']}/generate", headers=ed, json={
        "voucher_ids": [v.id], "destination_ids": [d["id"]], "banner_size": None}).json()["created_post_ids"][0]
    p = client.get(f"/api/v1/posts/{pid}", headers=ed).json()
    p = client.post(f"/api/v1/posts/{pid}/submit", headers=ed, json={"version": p["version"]}).json()
    p = client.post(f"/api/v1/posts/{pid}/approve", headers=rv, json={"version": p["version"]}).json()
    p = client.post(f"/api/v1/posts/{pid}/schedule", headers=ed,
                    json={"version": p["version"], "scheduled_at": iso(utcnow() + timedelta(minutes=10))}).json()
    assert p["status"] == "SCHEDULED", p
    post = db.get(Post, pid)
    post.scheduled_at = utcnow() - timedelta(minutes=1)  # due now
    db.commit()
    return {"post_id": pid, "dest_id": d["id"], "voucher": v}


def _drain(db):
    """Simulate beat + worker: dispatch outbox events that are due and run their jobs synchronously."""
    sent = []
    jobs.dispatch_pending(db, sent.append)
    for jid in sent:
        jobs.run_job(SessionLocal, jid)
    return sent


def _status(db, pid):
    db.rollback()
    db.expire_all()  # sessions use expire_on_commit=False; rollback after a commit is a no-op
    return db.get(Post, pid)


def test_publish_success_records_attempt_and_external_id(db, page_world, mock_mode):
    assert psvc.process_due(db)["enqueued"] == 1
    db.commit()
    assert _status(db, page_world["post_id"]).status == "PUBLISHING"
    assert len(_drain(db)) == 1
    p = _status(db, page_world["post_id"])
    assert p.status == "PUBLISHED" and p.external_post_id == f"mock-{p.id}" and p.evidence_level == "verified"
    attempts = db.scalars(select(PublishAttempt).where(PublishAttempt.post_id == p.id)).all()
    assert [(a.attempt_no, a.outcome) for a in attempts] == [(1, "published")]
    # A second beat run does nothing (no duplicate publish).
    assert psvc.process_due(db)["enqueued"] == 0
    assert MockProvider.CALLS == [p.id]


def test_rate_limited_respects_retry_after_then_fails_bounded(db, page_world, mock_mode):
    MockProvider.BEHAVIOURS[page_world["dest_id"]] = [PublishResult("rate_limited", retry_after=120, provider_code="429")] * 3
    psvc.process_due(db)
    db.commit()
    _drain(db)
    p = _status(db, page_world["post_id"])
    assert p.status == "PUBLISHING" and "120s" in p.last_error
    ev = db.scalars(select(OutboxEvent).where(OutboxEvent.state == "pending")).all()
    assert len(ev) == 1 and ev[0].next_attempt_at > utcnow() + timedelta(seconds=100)
    assert _drain(db) == []  # not due yet → nothing sent early
    for _ in range(2):
        for e in db.scalars(select(OutboxEvent).where(OutboxEvent.state == "pending")).all():
            e.next_attempt_at = utcnow() - timedelta(seconds=1)
        db.commit()
        _drain(db)
    p = _status(db, page_world["post_id"])
    assert p.status == "FAILED" and len(MockProvider.CALLS) == 3  # bounded: publish_max_attempts=3
    assert db.scalar(select(Notification).where(Notification.kind == "publish_failed"))


def test_unknown_outcome_never_retried_and_reconciled(client, auth, db, page_world, mock_mode):
    MockProvider.BEHAVIOURS[page_world["dest_id"]] = [PublishResult("unknown", provider_code="unknown")]
    psvc.process_due(db)
    db.commit()
    _drain(db)
    p = _status(db, page_world["post_id"])
    assert p.status == "UNKNOWN" and len(MockProvider.CALLS) == 1
    assert db.scalars(select(OutboxEvent).where(OutboxEvent.state == "pending")).all() == []
    assert db.scalar(select(Notification).where(Notification.kind == "publish_unknown")).severity == "critical"
    pj = client.get(f"/api/v1/posts/{p.id}", headers=auth("editor")).json()
    assert client.post(f"/api/v1/posts/{p.id}/retry", headers=auth("editor"), json={"version": pj["version"]}).status_code == 409
    r = client.post(f"/api/v1/posts/{p.id}/reconcile", headers=auth("reviewer"), json={
        "version": pj["version"], "outcome": "published", "external_id": "123_456", "note": "checked page manually"})
    assert r.status_code == 200 and r.json()["status"] == "PUBLISHED" and r.json()["evidence_level"] == "self_reported"


def test_auth_error_pauses_destination_and_alerts(client, auth, db, page_world, mock_mode):
    MockProvider.BEHAVIOURS[page_world["dest_id"]] = [PublishResult("auth_error", provider_code="190",
                                                                    sanitized_error="token expired")]
    psvc.process_due(db)
    db.commit()
    _drain(db)
    p = _status(db, page_world["post_id"])
    d = db.get(Destination, page_world["dest_id"])
    assert p.status == "SCHEDULED" and d.paused_reason and "190" in d.paused_reason
    assert db.scalar(select(Notification).where(Notification.kind == "auth_error")).severity == "critical"
    # Paused destination blocks the next beat; resume unblocks.
    assert psvc.process_due(db)["blocked"] == 1
    db.commit()
    dj = client.get(f"/api/v1/destinations/{d.id}", headers=auth("operator")).json()
    assert client.post(f"/api/v1/destinations/{d.id}/resume", headers=auth("operator"),
                       json={"version": dj["version"], "note": "new token"}).json()["paused_reason"] is None


def test_guard_rechecked_right_before_provider_call(client, auth, db, page_world, mock_mode):
    psvc.process_due(db)
    db.commit()
    client.put("/api/v1/settings/global-stop", headers=auth("admin"), json={"paused": True, "reason": "incident"})
    _drain(db)
    p = _status(db, page_world["post_id"])
    assert p.status == "SCHEDULED" and "global_pause" in p.last_error and MockProvider.CALLS == []


def test_two_claimers_only_one_wins(db, page_world, mock_mode):
    p = db.get(Post, page_world["post_id"])
    s2 = SessionLocal()
    try:
        p2 = s2.get(Post, p.id)
        j1 = publisher.claim_for_publish(db, p, utcnow())
        db.commit()
        j2 = publisher.claim_for_publish(s2, p2, utcnow())
        s2.commit()
    finally:
        s2.close()
    assert (j1 is None) != (j2 is None)
    assert len(db.scalars(select(Job).where(Job.type == "publish_post")).all()) == 1


def test_publish_off_routes_page_posts_to_manual_queue(client, auth, db, page_world):
    assert config.get_settings().publish_mode == "off"
    assert psvc.process_due(db)["manual_ready"] == 1
    db.commit()
    p = client.get(f"/api/v1/posts/{page_world['post_id']}", headers=auth("operator")).json()
    assert p["status"] == "MANUAL_READY"
    bad = client.post(f"/api/v1/posts/{p['id']}/manual-confirm", headers=auth("operator"), json={
        "version": p["version"], "outcome": "posted", "permalink": "https://www.facebook.com/otherpage/posts/1"})
    assert bad.status_code == 422
    ok = client.post(f"/api/v1/posts/{p['id']}/manual-confirm", headers=auth("operator"), json={
        "version": p["version"], "outcome": "posted", "permalink": "https://www.facebook.com/2lyvoucher/posts/987"})
    assert ok.json()["status"] == "MANUAL_REPORTED"


def test_missing_token_fails_closed_live_mode(db, page_world, monkeypatch):
    monkeypatch.setattr(config.get_settings(), "publish_mode", "live")
    psvc.process_due(db)
    db.commit()
    _drain(db)
    p = _status(db, page_world["post_id"])
    assert p.status == "SCHEDULED" and db.get(Destination, page_world["dest_id"]).paused_reason.startswith("auth_error missing_token")


def test_credential_is_write_only_and_encrypted(client, auth, db, page_world, monkeypatch):
    d = client.get(f"/api/v1/destinations/{page_world['dest_id']}", headers=auth("admin")).json()
    r = client.put(f"/api/v1/destinations/{d['id']}/credential", headers=auth("admin"),
                   json={"version": d["version"], "token": "EAAB-super-secret-page-token"})
    assert r.status_code == 409 and r.json()["code"] == "encryption_not_configured"  # fail closed without key
    monkeypatch.setattr(config.get_settings(), "encryption_key", "k" * 40)
    r = client.put(f"/api/v1/destinations/{d['id']}/credential", headers=auth("admin"),
                   json={"version": d["version"], "token": "EAAB-super-secret-page-token"})
    assert r.status_code == 200 and r.json()["has_credential"] is True
    assert "EAAB" not in r.text and "encrypted_credential" not in r.json()
    db.rollback()
    stored = db.get(Destination, d["id"]).encrypted_credential
    assert stored and "EAAB" not in stored and prov.resolve_credential(db.get(Destination, d["id"])) == "EAAB-super-secret-page-token"
    audit_text = " ".join(str(a.sanitized_diff) for a in db.scalars(select(AuditLog)).all())
    assert "EAAB" not in audit_text
    assert client.put(f"/api/v1/destinations/{d['id']}/credential", headers=auth("operator"),
                      json={"version": r.json()["version"], "token": "x" * 20}).status_code == 403


def test_mock_mode_forbidden_in_production():
    from pydantic import ValidationError

    from app.core.config import Settings

    with pytest.raises(ValidationError):
        Settings(app_env="production", publish_mode="mock", session_secret="s" * 40,
                 database_url="mysql+pymysql://u:p@h/db", cookie_secure=True)


# ---------- real provider adapters with mocked HTTP ----------

@pytest.fixture
def dns(monkeypatch):
    monkeypatch.setattr(netguard.socket, "getaddrinfo",
                        lambda h, p, proto=0: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("149.154.167.220", p))])


def _dest(channel, ext, token="123456:ABCdefSECRET"):
    d = Destination(id=1, channel=channel, external_id=ext, name="x", url="https://t.me/x")
    d.secret_ref = "TG_TOKEN_TEST"
    return d, token


def test_telegram_success_and_token_redaction(dns, monkeypatch):
    d, tok = _dest("telegram_channel", "deals2ly")
    monkeypatch.setenv("TG_TOKEN_TEST", tok)
    calls = []

    def handler(req):
        calls.append(str(req.url))
        if len(calls) == 1:
            return httpx.Response(200, json={"ok": True, "result": {"message_id": 42}})
        return httpx.Response(400, json={"ok": False, "error_code": 400, "description": f"bad request for bot{tok}"})

    p = TelegramProvider(d, httpx.Client(transport=httpx.MockTransport(handler)))
    r = p.publish(PublishRequest(post_id=1, body="hello", link_url="https://2ly.vn"))
    assert r.outcome == "published" and r.external_id == "42" and r.permalink == "https://t.me/deals2ly/42"
    r2 = p.publish(PublishRequest(post_id=1, body="hello", link_url="https://2ly.vn"))
    assert r2.outcome == "permanent" and tok not in (r2.sanitized_error or "") and "SECRET" not in (r2.sanitized_error or "")


def test_telegram_429_and_network_classification(dns, monkeypatch):
    d, tok = _dest("telegram_channel", "deals2ly")
    monkeypatch.setenv("TG_TOKEN_TEST", tok)
    r = TelegramProvider(d, httpx.Client(transport=httpx.MockTransport(
        lambda req: httpx.Response(429, json={"ok": False, "error_code": 429, "description": "Too Many Requests",
                                              "parameters": {"retry_after": 33}})))).publish(PublishRequest(1, "x", "https://2ly.vn"))
    assert r.outcome == "rate_limited" and r.retry_after == 33

    def connect_fail(req):
        raise httpx.ConnectError("refused")

    def read_timeout(req):
        raise httpx.ReadTimeout("slow")

    assert TelegramProvider(d, httpx.Client(transport=httpx.MockTransport(connect_fail))).publish(
        PublishRequest(1, "x", "https://2ly.vn")).outcome == "transient"
    assert TelegramProvider(d, httpx.Client(transport=httpx.MockTransport(read_timeout))).publish(
        PublishRequest(1, "x", "https://2ly.vn")).outcome == "unknown"
    assert TelegramProvider(d, httpx.Client(transport=httpx.MockTransport(
        lambda req: httpx.Response(502, text="bad gateway")))).publish(PublishRequest(1, "x", "https://2ly.vn")).outcome == "unknown"


def test_facebook_page_error_mapping(dns, monkeypatch):
    d, tok = _dest("facebook_page", "2lyvoucher", token="EAABtoken")
    monkeypatch.setenv("TG_TOKEN_TEST", tok)

    def resp(status, body):
        return FacebookPageProvider(d, httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(status, json=body))))

    ok = resp(200, {"id": "111_222"}).publish(PublishRequest(1, "x", "https://2ly.vn"))
    assert ok.outcome == "published" and ok.external_id == "111_222"
    assert resp(400, {"error": {"code": 190, "message": "Error validating access token"}}).publish(
        PublishRequest(1, "x", "https://2ly.vn")).outcome == "auth_error"
    assert resp(400, {"error": {"code": 4, "message": "Application request limit reached"}}).publish(
        PublishRequest(1, "x", "https://2ly.vn")).outcome == "rate_limited"
    assert resp(400, {"error": {"code": 100, "message": "Invalid parameter"}}).publish(
        PublishRequest(1, "x", "https://2ly.vn")).outcome == "permanent"


def test_provider_hosts_are_egress_checked(monkeypatch):
    monkeypatch.setattr(netguard.socket, "getaddrinfo",
                        lambda h, p, proto=0: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.1", p))])
    d, tok = _dest("telegram_channel", "deals2ly")
    monkeypatch.setenv("TG_TOKEN_TEST", tok)
    r = TelegramProvider(d).publish(PublishRequest(1, "x", "https://2ly.vn"))
    assert r.outcome == "permanent" and r.provider_code == "egress_blocked"


def test_notifications_periodic_and_ack(client, auth, db, page_world):
    from app.services.notifications import periodic_checks

    v = page_world["voucher"]
    v = db.get(type(v), v.id)
    v.expires_at = utcnow() + timedelta(hours=3)
    db.commit()
    assert periodic_checks(db)["expiring_vouchers"] == 1
    db.commit()
    assert periodic_checks(db)["expiring_vouchers"] == 0  # deduplicated
    db.commit()
    items = client.get("/api/v1/notifications?unacked=true", headers=auth("analyst")).json()["items"]
    assert items and items[0]["kind"] == "voucher_expiring"
    n = client.post(f"/api/v1/notifications/{items[0]['id']}/ack", headers=auth("analyst")).json()
    assert n["acknowledged_at"]
