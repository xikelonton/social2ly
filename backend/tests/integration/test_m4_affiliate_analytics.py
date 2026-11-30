"""M4: affiliate reconciliation (no double commission, reversals), webhook auth/replay, analytics, export, E2E."""
import hashlib
import hmac
import json
import socket
import time
from datetime import timedelta
from decimal import Decimal

import httpx
import pytest
from sqlalchemy import select

from app.core import config, netguard
from app.core.db import utcnow
from app.models import AffiliateOrder, AffiliateOrderEvent, ClickEvent, Post, TrackingLink
from app.services import affiliate as asvc
from app.services import analytics as an
from tests.conftest import iso
from tests.integration.test_m2_workflow import world  # noqa: F401  (fixture reuse)

SECRET = "w" * 32


def _o(oid="A1", status="pending", commission="1500", updated=None, subid=None):
    return asvc.OrderInput(provider="accesstrade", external_order_id=oid, status=status, commission=Decimal(commission),
                           occurred_at=utcnow() - timedelta(hours=1), subid=subid, provider_updated_at=updated)


def test_upsert_idempotent_and_reversal(db):
    t0 = utcnow()
    o, out = asvc.upsert_order(db, _o(updated=t0), "api")
    assert out == "created" and o.status == "pending"
    assert asvc.upsert_order(db, _o(updated=t0), "api")[1] == "duplicate_event"
    assert asvc.upsert_order(db, _o(status="approved", updated=t0 + timedelta(minutes=1)), "api")[1] == "updated"
    # Out-of-order (older) pending update is ignored.
    assert asvc.upsert_order(db, _o(status="pending", updated=t0 + timedelta(seconds=30)), "api")[1] == "stale"
    # approved → rejected is a reversal, not a silent replacement.
    o, out = asvc.upsert_order(db, _o(status="rejected", updated=t0 + timedelta(minutes=5)), "api")
    db.commit()
    assert out == "updated" and o.status == "reversed"
    assert db.scalar(select(AffiliateOrder.id).where(AffiliateOrder.external_order_id == "A1")) == o.id
    assert len(db.scalars(select(AffiliateOrder)).all()) == 1  # never duplicated
    events = [(e.from_status, e.to_status) for e in db.scalars(select(AffiliateOrderEvent).order_by(AffiliateOrderEvent.id))]
    assert (None, "pending") in events and ("approved", "reversed") in events


def test_at_status_mapping():
    assert asvc.at_status({"order_approved": 1, "is_confirmed": 1}) == "approved"
    assert asvc.at_status({"order_approved": 1, "is_confirmed": 0}) == "pending"
    assert asvc.at_status({"order_reject": 2}) == "rejected"
    assert asvc.at_status({"order_pending": 1}) == "pending"


def _signed(client, body: dict, ts=None, secret=SECRET):
    raw = json.dumps(body).encode()
    ts = str(ts or int(time.time()))
    sig = hmac.new(secret.encode(), ts.encode() + b"." + raw, hashlib.sha256).hexdigest()
    return client.post("/api/v1/webhooks/affiliate/partnerx", content=raw,
                       headers={"X-Timestamp": ts, "X-Signature": f"sha256={sig}", "Content-Type": "application/json"})


def test_webhook_signature_replay_and_no_double_commission(client, db, monkeypatch):
    body = {"event_id": "e1", "order_id": "W1", "status": "approved", "commission": "2000",
            "occurred_at": iso(utcnow() - timedelta(hours=2))}
    assert _signed(client, body).status_code == 503  # not configured → fail closed
    monkeypatch.setattr(config.get_settings(), "affiliate_webhook_secret", SECRET)
    assert _signed(client, body, secret="x" * 32).status_code == 401
    assert _signed(client, body, ts=int(time.time()) - 3600).status_code == 401  # stale timestamp
    r1 = _signed(client, body)
    r2 = _signed(client, body)  # replay of the same event
    assert r1.json()["outcome"] == "created" and r2.json()["outcome"] == "duplicate_event"
    r3 = _signed(client, {**body, "event_id": "e2", "status": "rejected"})
    assert r3.json()["order_status"] == "reversed"
    db.expire_all()
    rows = db.scalars(select(AffiliateOrder).where(AffiliateOrder.provider == "partnerx")).all()
    assert len(rows) == 1 and rows[0].commission == Decimal("2000.00")


def test_csv_import_preview_commit(client, auth):
    header = ",".join(asvc.CSV_COLUMNS) + "\n"
    ok = f"accesstrade,C1,approved,1500,VND,{iso(utcnow() - timedelta(days=1))},p1,50000,highlands,\n"
    bad = "accesstrade,C2,weird,abc,VND,2026-12-01T10:00:00,,,,\n"
    r = client.post("/api/v1/affiliate/import?mode=preview", headers=auth("analyst"),
                    files={"file": ("o.csv", (header + ok + bad).encode(), "text/csv")})
    assert r.json()["summary"] == {"total": 2, "invalid": 1}
    r = client.post("/api/v1/affiliate/import?mode=commit", headers={**auth("analyst"), "Idempotency-Key": "o-1"},
                    files={"file": ("o.csv", (header + ok + bad).encode(), "text/csv")})
    assert r.status_code == 422
    h = {**auth("analyst"), "Idempotency-Key": "o-2"}
    r1 = client.post("/api/v1/affiliate/import?mode=commit", headers=h, files={"file": ("o.csv", (header + ok).encode(), "text/csv")})
    r2 = client.post("/api/v1/affiliate/import?mode=commit", headers=h, files={"file": ("o.csv", (header + ok).encode(), "text/csv")})
    assert r1.json()["outcomes"] == {"created": 1} and r2.json() == r1.json()
    assert client.post("/api/v1/affiliate/import", headers=auth("operator"),
                       files={"file": ("o.csv", b"x", "text/csv")}).status_code == 403


def test_accesstrade_order_sync(db, monkeypatch):
    monkeypatch.setenv("ACCESSTRADE_API_KEY", "k-123")
    monkeypatch.setattr(netguard.socket, "getaddrinfo",
                        lambda h, p, proto=0: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("103.1.1.1", p))])
    seen = []

    def handler(req):
        seen.append((req.url.path, req.headers["authorization"], req.url.params["since"]))
        return httpx.Response(200, json={"total": 2, "data": [
            {"order_id": "AT1", "merchant": "highlandscoffee", "pub_commission": 1500, "billing": 59000, "is_confirmed": 1,
             "order_approved": 1, "order_pending": 0, "order_reject": 0, "sales_time": "2026-11-29T10:00:00",
             "update_time": "2026-11-30T08:00:00", "utm_content": "999"},
            {"order_id": "AT2", "merchant": "highlandscoffee", "pub_commission": 1500, "is_confirmed": 0,
             "order_approved": 0, "order_pending": 1, "order_reject": 0, "sales_time": "2026-11-29T11:00:00"}]})

    now = utcnow()
    res = asvc.sync_accesstrade(db, now - timedelta(days=2), now, http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    assert res["fetched"] == 2 and res["created"] == 2
    assert seen[0][0] == "/v1/order-list" and seen[0][1] == "Token k-123" and seen[0][2].endswith("Z")
    st = {o.external_order_id: o.status for o in db.scalars(select(AffiliateOrder)).all()}
    assert st == {"AT1": "approved", "AT2": "pending"}


def test_analytics_e2e_from_post_to_commission(client, auth, db, world, monkeypatch):  # noqa: F811
    """E2E: voucher → group → campaign → approve → schedule → manual confirm → click → order → analytics."""
    d = client.get(f"/api/v1/destinations/{world['dest']['id']}", headers=auth("analyst")).json()
    client.patch(f"/api/v1/destinations/{d['id']}", headers=auth("operator"), json={"version": d["version"], "use_redirect": True})
    pid = client.post(f"/api/v1/campaigns/{world['campaign']['id']}/generate", headers=auth("editor"), json={
        "voucher_ids": list(world["vouchers"].values()), "destination_ids": [d["id"]], "banner_size": None}).json()["created_post_ids"][0]
    p = client.get(f"/api/v1/posts/{pid}", headers=auth("editor")).json()
    p = client.post(f"/api/v1/posts/{pid}/submit", headers=auth("editor"), json={"version": p["version"]}).json()
    p = client.post(f"/api/v1/posts/{pid}/approve", headers=auth("reviewer"), json={"version": p["version"]}).json()
    p = client.post(f"/api/v1/posts/{pid}/schedule", headers=auth("editor"), json={"version": p["version"]}).json()
    post = db.get(Post, pid)
    post.scheduled_at = utcnow() - timedelta(minutes=1)
    db.commit()
    client.post("/api/v1/assistant/process-due", headers=auth("admin"))
    p = client.get(f"/api/v1/posts/{pid}", headers=auth("operator")).json()
    client.post(f"/api/v1/posts/{pid}/manual-confirm", headers=auth("operator"), json={
        "version": p["version"], "outcome": "posted", "permalink": "https://www.facebook.com/groups/sanvoucherdouong/posts/1"})
    slug = db.scalar(select(TrackingLink.opaque_slug).where(TrackingLink.post_id == pid))
    for i in range(4):
        client.get(f"/r/{slug}", follow_redirects=False, headers={"User-Agent": f"Mozilla/5.0 (iPhone) Mobile {i}"})
    client.get(f"/r/{slug}", follow_redirects=False, headers={"User-Agent": "Googlebot/2.1"})
    asvc.upsert_order(db, _o("E1", "approved", "1500", subid=str(pid)), "api")
    asvc.upsert_order(db, _o("E2", "pending", "1500", subid=str(pid)), "api")
    asvc.upsert_order(db, _o("E3", "approved", "1500", subid="unknown-sub"), "api")
    db.commit()
    s = client.get("/api/v1/analytics/summary", headers=auth("analyst")).json()
    assert s["clicks"] == 4 and s["bot_clicks_filtered"] == 1
    assert s["orders_approved"] == 2 and s["orders_pending"] == 1 and s["orders_unattributed"] == 1
    assert s["commission_approved"] == "3000.00" and s["ctr"] is None and s["posts_published"] == 1
    sc = client.get(f"/api/v1/analytics/summary?campaign_id={world['campaign']['id']}", headers=auth("analyst")).json()
    assert sc["orders_approved"] == 1 and sc["epc"] == 375.0 and sc["conversion_rate"] == 0.25
    rows = client.get("/api/v1/analytics/posts", headers=auth("analyst")).json()["items"]
    assert rows[0]["id"] == pid and rows[0]["clicks"] == 4
    w = client.get("/api/v1/analytics/websites", headers=auth("analyst")).json()["items"]
    assert any(r["name"] in world["vouchers"] for r in w)
    rec = client.get("/api/v1/analytics-recommendations", headers=auth("analyst")).json()
    assert rec["status"] == "insufficient_data" and rec["suggested_allocation"] is None
    assert client.get("/api/v1/analytics/summary", headers=auth("editor")).status_code == 403


def test_export_csv_formula_injection_safe(client, auth, db):
    asvc.upsert_order(db, asvc.OrderInput(provider="accesstrade", external_order_id="=HYPERLINK(\"http://x\")",
                                          status="approved", commission=Decimal("1"), occurred_at=utcnow() - timedelta(hours=1),
                                          merchant="@evil"), "csv")
    db.commit()
    r = client.get("/api/v1/analytics-export?kind=orders", headers=auth("analyst"))
    assert r.status_code == 200 and r.content.startswith("﻿".encode())
    text = r.content.decode("utf-8-sig")
    assert "'=HYPERLINK" in text and "'@evil" in text and ",=HYPERLINK" not in text


def test_csv_safe_unit():
    assert an.csv_safe("=1+1") == "'=1+1" and an.csv_safe("-5") == "'-5" and an.csv_safe("ok") == "ok"


def test_click_retention_purge(db, world, client, auth):  # noqa: F811
    pid = client.post(f"/api/v1/campaigns/{world['campaign']['id']}/generate", headers=auth("editor"), json={
        "voucher_ids": list(world["vouchers"].values()), "destination_ids": [world["dest"]["id"]], "banner_size": None}).json()["created_post_ids"][0]
    link = db.scalar(select(TrackingLink).where(TrackingLink.post_id == pid))
    db.add(ClickEvent(tracking_link_id=link.id, occurred_at=utcnow() - timedelta(days=400)))
    db.add(ClickEvent(tracking_link_id=link.id, occurred_at=utcnow()))
    db.commit()
    assert an.purge_clicks(db, utcnow()) == 1


@pytest.mark.parametrize("path", ["/api/v1/analytics/summary", "/api/v1/affiliate/orders"])
def test_requires_auth(client, path):
    assert client.get(path).status_code == 401
