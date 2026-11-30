def test_three_domains_configured_from_yaml(db, tmp_path):
    from pathlib import Path

    from sqlalchemy import select

    from app.cli import load_websites
    from app.models import Website

    cfg = Path(__file__).resolve().parents[3] / "configs" / "websites.example.yaml"
    assert load_websites(str(cfg)) == 0
    assert load_websites(str(cfg)) == 0  # idempotent
    db.expire_all()
    rows = {w.domain: w for w in db.scalars(select(Website)).all()}
    assert set(rows) == {"2ly.vn", "voucher-highlands.com.vn", "voucherhighlands.com.vn"}
    assert [rows[d].weight for d in ("2ly.vn", "voucher-highlands.com.vn", "voucherhighlands.com.vn")] == [60, 20, 20]
    assert all(w.adapter_type == "manual" for w in rows.values())


def test_create_website_requires_allowlisted_domain(client, auth):
    h = auth("admin")
    r = client.post("/api/v1/websites", headers=h, json={"domain": "evil.com", "base_url": "https://evil.com/"})
    assert r.status_code == 422 and r.json()["code"] == "domain_not_allowed"
    r = client.post("/api/v1/websites", headers=h, json={"domain": "2ly.vn", "base_url": "https://other.vn/"})
    assert r.status_code == 422 and r.json()["code"] == "invalid_base_url"
    r = client.post("/api/v1/websites", headers=h, json={"domain": "2ly.vn", "base_url": "https://2ly.vn/",
                                                       "timezone": "Mars/Base"})
    assert r.status_code == 422
    r = client.post("/api/v1/websites", headers=h, json={"domain": "2ly.vn", "base_url": "https://2ly.vn/",
                                                       "weight": 60})
    assert r.status_code == 201 and r.json()["timezone"] == "Asia/Ho_Chi_Minh"
    assert client.post("/api/v1/websites", headers=h, json={"domain": "2ly.vn",
                                                            "base_url": "https://2ly.vn/"}).status_code == 409


def test_secrets_rejected_in_config(client, auth):
    h = auth("admin")
    r = client.post("/api/v1/websites", headers=h, json={
        "domain": "2ly.vn", "base_url": "https://2ly.vn/", "adapter_type": "json_api",
        "config_json": {"endpoint": "https://2ly.vn/api", "api_token": "abc"}})
    assert r.status_code == 422 and r.json()["code"] == "secret_in_config"
    r = client.post("/api/v1/websites", headers=h, json={
        "domain": "2ly.vn", "base_url": "https://2ly.vn/", "adapter_type": "json_api",
        "config_json": {"endpoint": "https://2ly.vn/api", "secret_ref": "../etc"}})
    assert r.status_code == 422 and r.json()["code"] == "invalid_secret_ref"


def test_patch_version_check_and_canonical_alias(client, auth, sites):
    h = auth("admin")
    a, b = sites["voucher-highlands.com.vn"], sites["voucherhighlands.com.vn"]
    r = client.patch(f"/api/v1/websites/{b.id}", headers=h, json={"version": 1, "canonical_website_id": a.id})
    assert r.status_code == 200 and r.json()["canonical_website_id"] == a.id and r.json()["version"] == 2
    assert client.patch(f"/api/v1/websites/{b.id}", headers=h,
                        json={"version": 1, "enabled": False}).json()["code"] == "version_conflict"
    # No chains, no self-reference.
    r = client.patch(f"/api/v1/websites/{a.id}", headers=h, json={"version": 1, "canonical_website_id": b.id})
    assert r.status_code == 422
    r = client.patch(f"/api/v1/websites/{a.id}", headers=h, json={"version": 1, "canonical_website_id": a.id})
    assert r.status_code == 422


def test_disabled_site_blocks_new_sync_job(client, auth, sites):
    h = auth("admin")
    w = sites["2ly.vn"]
    r = client.patch(f"/api/v1/websites/{w.id}", headers=h, json={
        "version": 1, "adapter_type": "mock", "config_json": {"mock_items": []}, "enabled": False})
    assert r.status_code == 200
    r = client.post(f"/api/v1/websites/{w.id}/sync", headers=auth("editor"))
    assert r.status_code == 409 and r.json()["code"] == "website_disabled"


def test_manual_adapter_not_syncable(client, auth, sites):
    r = client.post(f"/api/v1/websites/{sites['2ly.vn'].id}/sync", headers=auth("editor"))
    assert r.status_code == 409 and r.json()["code"] == "adapter_not_syncable"


def test_list_pagination_limits(client, auth, sites):
    h = auth("analyst")
    r = client.get("/api/v1/websites?page_size=2", headers=h)
    assert r.status_code == 200 and r.json()["total"] == 3 and len(r.json()["items"]) == 2
    assert client.get("/api/v1/websites?page_size=101", headers=h).status_code == 422
