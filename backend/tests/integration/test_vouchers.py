from datetime import timedelta

from app.core.db import utcnow
from tests.conftest import iso, voucher_payload


def _create(client, auth, sites, brand, **over):
    r = client.post("/api/v1/vouchers", headers=auth("editor"),
                    json=voucher_payload(sites["2ly.vn"].id, brand.id, **over))
    return r


def test_create_and_duplicate(client, auth, sites, brand):
    r = _create(client, auth, sites, brand)
    assert r.status_code == 201, r.text
    v = r.json()
    assert v["status"] == "unverified" and v["current_revision"] == 1 and v["is_demo"] is False
    assert v["commission_amount"] == "1500.00"  # brand default
    assert "status_unverified" in v["eligibility"]
    r = _create(client, auth, sites, brand)
    assert r.status_code == 409 and r.json()["code"] == "duplicate_voucher"


def test_naive_datetime_rejected_and_offset_normalized_to_utc(client, auth, sites, brand):
    r = _create(client, auth, sites, brand, expires_at="2030-12-01T23:59:00")
    assert r.status_code == 422
    r = _create(client, auth, sites, brand, starts_at="2030-11-30T07:00:00+07:00", expires_at="2030-12-01T23:59:00+07:00")
    assert r.status_code == 201
    assert r.json()["expires_at"].startswith("2030-12-01T16:59:00") and r.json()["expires_at"].endswith(("+00:00", "Z"))


def test_expired_or_bad_range_rejected(client, auth, sites, brand):
    now = utcnow()
    r = _create(client, auth, sites, brand, expires_at=iso(now - timedelta(minutes=1)))
    assert r.status_code == 422 and any(d["code"] == "expired" for d in r.json()["details"])
    r = _create(client, auth, sites, brand, starts_at=iso(now + timedelta(days=3)), expires_at=iso(now + timedelta(days=2)))
    assert r.status_code == 422 and any(d["code"] == "invalid_range" for d in r.json()["details"])


def test_urls_must_belong_to_website(client, auth, sites, brand):
    r = _create(client, auth, sites, brand, landing_url="https://evil.com/x")
    assert r.status_code == 422 and r.json()["details"][0]["code"] == "host_not_allowed"
    r = _create(client, auth, sites, brand, source_url="http://2ly.vn/x")
    assert r.status_code == 422


def test_missing_expiry_or_source_goes_pending_review(client, auth, sites, brand):
    r = _create(client, auth, sites, brand, expires_at=None, source_url=None)
    assert r.status_code == 201 and r.json()["status"] == "pending_review"
    vid, ver = r.json()["id"], r.json()["version"]
    r = client.post(f"/api/v1/vouchers/{vid}/verify", headers=auth("reviewer"),
                    json={"version": ver, "evidence_ref": "screenshot-2026-11-30.png"})
    assert r.status_code == 422 and r.json()["code"] == "not_verifiable"


def test_cannot_create_verified_or_patch_status(client, auth, sites, brand):
    r = _create(client, auth, sites, brand, status="verified")
    assert r.status_code == 422
    v = _create(client, auth, sites, brand).json()
    r = client.patch(f"/api/v1/vouchers/{v['id']}", headers=auth("editor"), json={"version": v["version"], "status": "verified"})
    assert r.status_code == 422
    r = client.patch(f"/api/v1/vouchers/{v['id']}", headers=auth("editor"),
                     json={"version": v["version"], "verified_at": iso(utcnow())})
    assert r.status_code == 422


def test_verify_requires_evidence_and_records_session_user(client, auth, sites, brand, users):
    v = _create(client, auth, sites, brand).json()
    r = client.post(f"/api/v1/vouchers/{v['id']}/verify", headers=auth("reviewer"), json={"version": v["version"], "evidence_ref": ""})
    assert r.status_code == 422
    r = client.post(f"/api/v1/vouchers/{v['id']}/verify", headers=auth("analyst"),
                    json={"version": v["version"], "evidence_ref": "https://2ly.vn/highlands (checked)"})
    assert r.status_code == 403
    r = client.post(f"/api/v1/vouchers/{v['id']}/verify", headers=auth("reviewer"),
                    json={"version": v["version"], "evidence_ref": "https://2ly.vn/highlands (checked)", "verified_by": 999})
    assert r.status_code == 200
    out = r.json()
    assert out["status"] == "verified" and out["verified_by"] == users["reviewer"].id and out["eligibility"] == []


def test_edit_after_verify_invalidates_and_creates_revision(client, auth, sites, brand):
    v = _create(client, auth, sites, brand).json()
    v = client.post(f"/api/v1/vouchers/{v['id']}/verify", headers=auth("reviewer"),
                    json={"version": v["version"], "evidence_ref": "evidence-1"}).json()
    r = client.patch(f"/api/v1/vouchers/{v['id']}", headers=auth("editor"),
                     json={"version": v["version"], "conditions": "Điều kiện mới"})
    assert r.status_code == 200
    out = r.json()
    assert out["status"] == "unverified" and out["verified_at"] is None and out["current_revision"] == 2
    revs = client.get(f"/api/v1/vouchers/{v['id']}/revisions", headers=auth("analyst")).json()
    assert [x["revision"] for x in revs] == [2, 1]
    assert revs[0]["snapshot_json"]["conditions"] == "Điều kiện mới" and revs[0]["payload_hash"] != revs[1]["payload_hash"]
    # Stale version is rejected.
    r = client.patch(f"/api/v1/vouchers/{v['id']}", headers=auth("editor"), json={"version": v["version"], "title": "x"})
    assert r.status_code == 409


def test_noop_patch_keeps_verification(client, auth, sites, brand):
    v = _create(client, auth, sites, brand).json()
    v = client.post(f"/api/v1/vouchers/{v['id']}/verify", headers=auth("reviewer"),
                    json={"version": v["version"], "evidence_ref": "evidence-1"}).json()
    r = client.patch(f"/api/v1/vouchers/{v['id']}", headers=auth("editor"),
                     json={"version": v["version"], "conditions": v["conditions"]})
    assert r.json()["status"] == "verified" and r.json()["current_revision"] == 1


def test_revoke(client, auth, sites, brand):
    v = _create(client, auth, sites, brand).json()
    r = client.post(f"/api/v1/vouchers/{v['id']}/revoke", headers=auth("reviewer"), json={"version": v["version"], "reason": ""})
    assert r.status_code == 422
    r = client.post(f"/api/v1/vouchers/{v['id']}/revoke", headers=auth("reviewer"),
                    json={"version": v["version"], "reason": "Brand dừng chương trình"})
    assert r.status_code == 200 and r.json()["status"] == "revoked"
    v2 = r.json()
    assert client.post(f"/api/v1/vouchers/{v['id']}/verify", headers=auth("reviewer"),
                       json={"version": v2["version"], "evidence_ref": "e"*5}).status_code == 409
    assert client.patch(f"/api/v1/vouchers/{v['id']}", headers=auth("editor"),
                        json={"version": v2["version"], "title": "x"}).status_code == 409


def test_alias_site_rejects_vouchers(client, auth, sites, brand, db):
    alias = sites["voucherhighlands.com.vn"]
    alias.canonical_website_id = sites["voucher-highlands.com.vn"].id
    db.commit()
    r = client.post("/api/v1/vouchers", headers=auth("editor"), json=voucher_payload(
        alias.id, brand.id, source_url="https://voucherhighlands.com.vn/", landing_url="https://voucherhighlands.com.vn/"))
    assert r.status_code == 422 and r.json()["code"] == "website_is_alias"


def test_idempotency_key(client, auth, sites, brand):
    h = {**auth("editor"), "Idempotency-Key": "abc-123"}
    p = voucher_payload(sites["2ly.vn"].id, brand.id)
    r1 = client.post("/api/v1/vouchers", headers=h, json=p)
    r2 = client.post("/api/v1/vouchers", headers=h, json=p)
    assert r1.status_code == r2.status_code == 201 and r1.json()["id"] == r2.json()["id"]
    r3 = client.post("/api/v1/vouchers", headers=h, json={**p, "title": "khác"})
    assert r3.status_code == 409 and r3.json()["code"] == "idempotency_conflict"


def test_list_filters(client, auth, sites, brand):
    _create(client, auth, sites, brand, external_id="a")
    _create(client, auth, sites, brand, external_id="b", expires_at=None)
    h = auth("analyst")
    assert client.get("/api/v1/vouchers?status=pending_review", headers=h).json()["total"] == 1
    assert client.get("/api/v1/vouchers?q=a", headers=h).json()["total"] >= 1
    assert client.get("/api/v1/vouchers?status=bogus", headers=h).status_code == 422


def test_audit_trail_for_voucher(client, auth, sites, brand):
    v = _create(client, auth, sites, brand).json()
    client.post(f"/api/v1/vouchers/{v['id']}/verify", headers=auth("reviewer"),
                json={"version": v["version"], "evidence_ref": "evidence-1"})
    r = client.get(f"/api/v1/audit?object_type=voucher&object_id={v['id']}", headers=auth("admin")).json()
    assert {e["action"] for e in r["items"]} >= {"voucher.create", "voucher.verify"}
    assert all(e["request_id"] for e in r["items"])
