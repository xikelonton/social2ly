"""M2 gate: draft → manual flow end to end, cross-domain dedup, guards, approvals, tracking."""
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import select

from app.core.db import utcnow
from app.models import ClickEvent, Post, Voucher, Website
from app.services import posts as psvc
from app.services import vouchers as vsvc
from tests.conftest import iso

GROUP_URL = "https://www.facebook.com/groups/sanvoucherdouong"


@pytest.fixture
def world(client, auth, db, sites, brand, users):
    """3 sites, a verified Highlands offer on each (same real-world offer), an allowed group, an active campaign."""
    now = utcnow()
    exp = (now + timedelta(days=5)).replace(microsecond=0)
    ids = {}
    for domain in sites:
        w = db.get(Website, sites[domain].id)
        data = vsvc.VoucherInput(brand_id=brand.id, title="Mua 2 ly giảm 20%", external_id=f"x-{domain}",
                                 conditions="Áp dụng đơn từ 2 ly", source_url=f"https://{domain}/s",
                                 landing_url=f"https://{domain}/highlands", starts_at=now - timedelta(hours=1),
                                 expires_at=exp)
        v = vsvc.create_voucher(db, w, brand, data, users["editor"].id)
        vsvc.verify_voucher(db, v, w, users["reviewer"].id, "checked on brand site")
        ids[domain] = v.id
    db.commit()
    ed, op = auth("editor"), auth("operator")
    d = client.post("/api/v1/destinations", headers=op, json={
        "channel": "facebook_group", "name": "Săn voucher đồ uống", "url": GROUP_URL,
        "rules_text": "Cho phép đăng khuyến mại, 1 bài/ngày", "max_posts_per_window": 1, "window_minutes": 1440}).json()
    d = client.post(f"/api/v1/destinations/{d['id']}/verify", headers=op, json={
        "version": d["version"], "allows_affiliate": True, "evidence_ref": "screenshot rules 2026-11-30"}).json()
    c = client.post("/api/v1/campaigns", headers=ed, json={
        "name": "Highlands tháng 12", "slug": "hl-dec", "brand_id": brand.id, "start_at": iso(now - timedelta(hours=1)),
        "end_at": iso(now + timedelta(days=30)), "allocation_json": {str(sites["2ly.vn"].id): 60,
                                                                    str(sites["voucher-highlands.com.vn"].id): 20,
                                                                    str(sites["voucherhighlands.com.vn"].id): 20}}).json()
    c = client.patch(f"/api/v1/campaigns/{c['id']}", headers=ed, json={"version": c["version"], "status": "active"}).json()
    return {"vouchers": ids, "dest": d, "campaign": c, "exp": exp}


def _generate(client, auth, world, **over):
    body = {"voucher_ids": list(world["vouchers"].values()), "destination_ids": [world["dest"]["id"]], **over}
    r = client.post(f"/api/v1/campaigns/{world['campaign']['id']}/generate", headers=auth("editor"), json=body)
    assert r.status_code == 200, r.text
    return r.json()


def _post(client, auth, pid):
    return client.get(f"/api/v1/posts/{pid}", headers=auth("analyst")).json()


def test_unverified_group_is_locked(client, auth, world, sites):
    op = auth("operator")
    d = client.post("/api/v1/destinations", headers=op, json={
        "channel": "facebook_group", "name": "Nhóm mới", "url": "https://www.facebook.com/groups/nhommoi"}).json()
    assert d["permission_status"] == "unverified" and d["allows_affiliate"] is False
    r = client.post(f"/api/v1/campaigns/{world['campaign']['id']}/generate", headers=auth("editor"),
                    json={"voucher_ids": [world["vouchers"]["2ly.vn"]], "destination_ids": [d["id"]]})
    assert r.json()["created_post_ids"] == []
    assert "destination_not_allowed" in r.json()["skipped"][0]["reasons"]
    # verify needs rules + evidence
    r = client.post(f"/api/v1/destinations/{d['id']}/verify", headers=op,
                    json={"version": d["version"], "allows_affiliate": True, "evidence_ref": "rules ok"})
    assert r.status_code == 422 and r.json()["code"] == "rules_required"


def test_destination_url_validation(client, auth):
    op = auth("operator")
    for ch, url in [("facebook_group", "https://www.facebook.com/somepage"), ("facebook_group", "http://facebook.com/groups/x"),
                    ("telegram_channel", "https://telegram.me/x"), ("facebook_page", "https://evil.com/page")]:
        r = client.post("/api/v1/destinations", headers=op, json={"channel": ch, "name": "x", "url": url})
        assert r.status_code == 422, (ch, url)
    assert client.post("/api/v1/destinations", headers=auth("analyst"),
                       json={"channel": "telegram_channel", "name": "x", "url": "https://t.me/deals2ly"}).status_code == 403


def test_full_draft_to_manual_flow(client, auth, db, world, users, sites):
    res = _generate(client, auth, world)
    # Same offer on 3 domains → exactly ONE post for the group (cross-domain dedup).
    assert len(res["created_post_ids"]) == 1
    assert sum(1 for s in res["skipped"] if "same_offer_other_website" in s["reasons"]) == 2
    pid = res["created_post_ids"][0]
    p = _post(client, auth, pid)
    assert p["status"] == "DRAFT" and p["media_id"] and p["scheduled_at"]
    assert "Liên kết có thể mang lại hoa hồng cho chúng tôi." in p["body"]
    q = parse_qs(urlsplit(p["link_url"]).query)
    assert q["utm_source"] == ["facebook"] and q["utm_medium"] == ["social"] and q["utm_campaign"] == ["hl-dec"]
    assert q["utm_content"] == [str(pid)] and p["link_url"] in p["body"]
    assert urlsplit(p["link_url"]).hostname in {w for w in sites}  # direct link to our own website
    # banner file is downloadable
    f = client.get(f"/api/v1/media/{p['media_id']}/file", headers=auth("analyst"))
    assert f.status_code == 200 and f.headers["content-type"] == "image/png" and f.content[:4] == b"\x89PNG"

    ed, rv, op = auth("editor"), auth("reviewer"), auth("operator")
    p = client.post(f"/api/v1/posts/{pid}/submit", headers=ed, json={"version": p["version"]}).json()
    assert p["status"] == "IN_REVIEW"
    # editor cannot approve; operator cannot approve
    assert client.post(f"/api/v1/posts/{pid}/approve", headers=ed, json={"version": p["version"]}).status_code == 403
    assert client.post(f"/api/v1/posts/{pid}/approve", headers=op, json={"version": p["version"]}).status_code == 403
    p = client.post(f"/api/v1/posts/{pid}/approve", headers=rv, json={"version": p["version"], "note": "ok"}).json()
    assert p["status"] == "APPROVED" and p["approval_id"]
    p = client.post(f"/api/v1/posts/{pid}/schedule", headers=ed, json={"version": p["version"]}).json()
    assert p["status"] == "SCHEDULED", p

    # Not yet due → not in queue; make it due and run the beat task.
    post = db.get(Post, pid)
    post.scheduled_at = utcnow() - timedelta(minutes=1)
    db.commit()
    assert client.post("/api/v1/assistant/process-due", headers=auth("admin")).json()["manual_ready"] == 1
    queue = client.get("/api/v1/assistant/queue", headers=op).json()["items"]
    assert len(queue) == 1 and queue[0]["can_post"] and queue[0]["destination"]["url"] == GROUP_URL
    p = _post(client, auth, pid)
    assert p["status"] == "MANUAL_READY"

    # Permalink must belong to the same group.
    bad = client.post(f"/api/v1/posts/{pid}/manual-confirm", headers=op, json={
        "version": p["version"], "outcome": "posted", "permalink": "https://www.facebook.com/groups/other/posts/1"})
    assert bad.status_code == 422 and bad.json()["code"] == "invalid_permalink"
    p = client.post(f"/api/v1/posts/{pid}/manual-confirm", headers=op, json={
        "version": p["version"], "outcome": "posted",
        "permalink": "https://www.facebook.com/groups/sanvoucherdouong/posts/123456"}).json()
    assert p["status"] == "MANUAL_REPORTED" and p["evidence_level"] == "self_reported" and p["published_at"]
    # Another person verifies the evidence.
    p = client.post(f"/api/v1/posts/{pid}/verify-evidence", headers=rv, json={"version": p["version"], "note": "seen"}).json()
    assert p["evidence_level"] == "verified"
    # Audit trail for the manual workflow.
    actions = {e["action"] for e in client.get(f"/api/v1/audit?object_type=post&object_id={pid}&page_size=100",
                                               headers=auth("admin")).json()["items"]}
    assert {"post.create", "post.submit", "post.approve", "post.schedule", "post.manual_confirm",
            "post.evidence_verified"} <= actions
    # Same offer cannot be generated again for this group within the dedup window.
    res2 = _generate(client, auth, world)
    assert res2["created_post_ids"] == [] and all("duplicate_offer" in s["reasons"] for s in res2["skipped"])


def _approved(client, auth, world):
    pid = _generate(client, auth, world, banner_size=None)["created_post_ids"][0]
    p = _post(client, auth, pid)
    p = client.post(f"/api/v1/posts/{pid}/submit", headers=auth("editor"), json={"version": p["version"]}).json()
    return client.post(f"/api/v1/posts/{pid}/approve", headers=auth("reviewer"), json={"version": p["version"]}).json()


def test_edit_after_approval_returns_to_draft(client, auth, world):
    p = _approved(client, auth, world)
    body = p["body"].replace("☕", "☕☕")
    p2 = client.patch(f"/api/v1/posts/{p['id']}", headers=auth("editor"), json={"version": p["version"], "body": body}).json()
    assert p2["status"] == "DRAFT" and p2["approval_id"] is None and p2["content_hash"] != p["content_hash"]
    r = client.post(f"/api/v1/posts/{p['id']}/schedule", headers=auth("editor"), json={"version": p2["version"]})
    assert r.status_code == 409
    appr = client.get(f"/api/v1/posts/{p['id']}/approvals", headers=auth("analyst")).json()
    assert [a["decision"] for a in appr] == ["revoked", "approved"]


def test_edit_validator_blocks_invented_facts(client, auth, world):
    p = _approved(client, auth, world)
    for body in [p["body"] + "\nGiảm thêm 50%!", p["body"].replace("Liên kết có thể mang lại hoa hồng cho chúng tôi.", ""),
                 p["body"] + "\nSắp hết, nhanh tay kẻo lỡ!", p["body"] + "\nĐối tác chính thức của Highlands",
                 p["body"] + "\nhttps://evil.com/x"]:
        r = client.patch(f"/api/v1/posts/{p['id']}", headers=auth("editor"), json={"version": p["version"], "body": body})
        assert r.status_code == 422 and r.json()["code"] == "content_invalid", body[-40:]


def test_source_change_after_approval_blocks(client, auth, db, world, users):
    p = _approved(client, auth, world)
    v = db.get(Voucher, p["voucher_id"])
    vsvc.apply_changes(db, v, db.get(Website, v.website_id), {"conditions": "Chỉ áp dụng thứ 2"}, users["editor"].id, reason="sync")
    db.commit()
    p2 = _post(client, auth, p["id"])
    assert p2["status"] == "DRAFT" and "Voucher đã thay đổi" in p2["last_error"]
    assert "voucher_changed" in p2["guard"] or "status_unverified" in p2["guard"]


def test_self_approval_forbidden(client, auth, world, db, users):
    pid = _generate(client, auth, world, banner_size=None)["created_post_ids"][0]
    p = _post(client, auth, pid)
    p = client.post(f"/api/v1/posts/{pid}/submit", headers=auth("editor"), json={"version": p["version"]}).json()
    # Give the editor the reviewer role too: still cannot approve own post.
    admin = auth("admin")
    u = client.get(f"/api/v1/users/{users['editor'].id}", headers=admin).json()
    client.patch(f"/api/v1/users/{u['id']}", headers=admin, json={"version": u["version"], "roles": ["editor", "reviewer"]})
    r = client.post(f"/api/v1/posts/{pid}/approve", headers=auth("editor"), json={"version": p["version"]})
    assert r.status_code == 403


def test_revoke_group_cancels_pending_and_blocks(client, auth, world):
    p = _approved(client, auth, world)
    d = client.get(f"/api/v1/destinations/{world['dest']['id']}", headers=auth("analyst")).json()
    r = client.post(f"/api/v1/destinations/{d['id']}/revoke", headers=auth("operator"),
                    json={"version": d["version"], "reason": "Admin nhóm cấm link affiliate"})
    assert r.status_code == 200 and r.json()["cancelled_posts"] == 1
    assert _post(client, auth, p["id"])["status"] == "CANCELLED"


def test_global_pause_blocks_schedule(client, auth, world):
    p = _approved(client, auth, world)
    client.put("/api/v1/settings/global-stop", headers=auth("admin"), json={"paused": True, "reason": "drill"})
    r = client.post(f"/api/v1/posts/{p['id']}/schedule", headers=auth("editor"), json={"version": p["version"]})
    assert r.status_code == 409 and any(d["code"] == "global_pause" for d in r.json()["details"])


def test_schedule_after_expiry_or_outside_campaign_rejected(client, auth, world):
    p = _approved(client, auth, world)
    late = iso(world["exp"] + timedelta(hours=1))
    r = client.post(f"/api/v1/posts/{p['id']}/schedule", headers=auth("editor"), json={"version": p["version"], "scheduled_at": late})
    codes = {d["code"] for d in r.json()["details"]}
    assert r.status_code == 409 and "after_voucher_expiry" in codes
    r = client.post(f"/api/v1/posts/{p['id']}/schedule", headers=auth("editor"),
                    json={"version": p["version"], "scheduled_at": "2026-12-01T10:00:00"})
    assert r.status_code == 422  # naive datetime


def test_rate_limit_per_group(client, auth, db, world, brand, users, sites):
    # second, different offer on the same group within 24h → rate limited at schedule
    w = db.get(Website, sites["2ly.vn"].id)
    now = utcnow()
    v2 = vsvc.create_voucher(db, w, brand, vsvc.VoucherInput(
        brand_id=brand.id, title="Freeship đơn 50k", external_id="other", conditions="Đơn từ 50k",
        source_url="https://2ly.vn/s2", landing_url="https://2ly.vn/l2", starts_at=now - timedelta(hours=1),
        expires_at=now + timedelta(days=5)), users["editor"].id)
    vsvc.verify_voucher(db, v2, w, users["reviewer"].id, "ok-evidence")
    db.commit()
    p1 = _approved(client, auth, world)
    t = iso(utcnow() + timedelta(hours=2))
    assert client.post(f"/api/v1/posts/{p1['id']}/schedule", headers=auth("editor"),
                       json={"version": p1["version"], "scheduled_at": t}).status_code == 200
    r = client.post(f"/api/v1/campaigns/{world['campaign']['id']}/generate", headers=auth("editor"),
                    json={"voucher_ids": [v2.id], "destination_ids": [world["dest"]["id"]], "banner_size": None})
    pid = r.json()["created_post_ids"][0]
    p = _post(client, auth, pid)
    p = client.post(f"/api/v1/posts/{pid}/submit", headers=auth("editor"), json={"version": p["version"]}).json()
    p = client.post(f"/api/v1/posts/{pid}/approve", headers=auth("reviewer"), json={"version": p["version"]}).json()
    r = client.post(f"/api/v1/posts/{pid}/schedule", headers=auth("editor"),
                    json={"version": p["version"], "scheduled_at": iso(utcnow() + timedelta(hours=5))})
    assert r.status_code == 409 and any(d["code"] == "rate_limited" for d in r.json()["details"])


def test_expired_voucher_and_overdue_manual_posts_expire(client, auth, db, world):
    p = _approved(client, auth, world)
    client.post(f"/api/v1/posts/{p['id']}/schedule", headers=auth("editor"),
                json={"version": p["version"], "scheduled_at": iso(utcnow() + timedelta(minutes=5))})
    post = db.get(Post, p["id"])
    post.scheduled_at = utcnow() - timedelta(hours=4)  # missed by more than the grace period
    db.commit()
    stats = psvc.process_due(db)
    db.commit()
    assert stats["expired"] == 1
    db.expire_all()
    assert db.get(Post, p["id"]).status == "EXPIRED"


def test_cancel_and_published_cannot_be_cancelled(client, auth, world):
    p = _approved(client, auth, world)
    r = client.post(f"/api/v1/posts/{p['id']}/cancel", headers=auth("reviewer"), json={"version": p["version"], "reason": "đổi kế hoạch"})
    assert r.json()["status"] == "CANCELLED"
    assert client.post(f"/api/v1/posts/{p['id']}/cancel", headers=auth("reviewer"),
                       json={"version": r.json()["version"], "reason": "again"}).status_code == 409


def test_redirect_tracking_and_no_open_redirect(client, auth, db, world):
    d = client.get(f"/api/v1/destinations/{world['dest']['id']}", headers=auth("analyst")).json()
    client.patch(f"/api/v1/destinations/{d['id']}", headers=auth("operator"), json={"version": d["version"], "use_redirect": True})
    pid = _generate(client, auth, world, banner_size=None)["created_post_ids"][0]
    p = _post(client, auth, pid)
    assert "/r/" in p["link_url"] and p["link_url"].startswith("https://social.2ly.vn/r/")
    slug = p["link_url"].rsplit("/", 1)[1]
    r = client.get(f"/r/{slug}", follow_redirects=False, headers={"User-Agent": "Mozilla/5.0 (iPhone) Mobile"})
    assert r.status_code == 302 and "utm_content=" in r.headers["location"]
    assert urlsplit(r.headers["location"]).hostname in {"2ly.vn", "voucher-highlands.com.vn", "voucherhighlands.com.vn"}
    client.get(f"/r/{slug}", follow_redirects=False, headers={"User-Agent": "facebookexternalhit/1.1"})
    clicks = db.scalars(select(ClickEvent)).all()
    assert [c.bot_flag for c in clicks] == [False, True] and clicks[0].coarse_device == "mobile"
    # Tampered target outside allowlist → refused.
    from app.models import TrackingLink

    link = db.scalar(select(TrackingLink).where(TrackingLink.opaque_slug == slug))
    link.validated_target = "https://evil.com/phish"
    db.commit()
    assert client.get(f"/r/{slug}", follow_redirects=False).status_code == 404
    assert client.get("/r/does-not-exist", follow_redirects=False).status_code == 404


def test_calendar_range(client, auth, world):
    _generate(client, auth, world, banner_size=None)
    now = utcnow()
    r = client.get("/api/v1/calendar", headers=auth("analyst"),
                   params={"start": iso(now - timedelta(days=1)), "end": iso(now + timedelta(days=10))})
    assert r.status_code == 200 and len(r.json()) == 1
    assert client.get("/api/v1/calendar", headers=auth("analyst"),
                      params={"start": iso(now), "end": iso(now + timedelta(days=90))}).status_code == 422


def test_highlands_sites_only_accept_highlands(client, auth, db, world, sites, users):
    from app.models import Brand

    w = db.get(Website, sites["voucher-highlands.com.vn"].id)
    w.config_json = {"allowed_brand_slugs": ["highlands"]}
    katinat = Brand(slug="katinat", name="Katinat")
    db.add(katinat)
    db.commit()
    now = utcnow()
    v = vsvc.create_voucher(db, w, katinat, vsvc.VoucherInput(
        brand_id=katinat.id, title="Katinat giảm 10k", external_id="k1", conditions="c",
        source_url="https://voucher-highlands.com.vn/s", landing_url="https://voucher-highlands.com.vn/k",
        starts_at=now - timedelta(hours=1), expires_at=now + timedelta(days=3)), users["editor"].id)
    vsvc.verify_voucher(db, v, w, users["reviewer"].id, "evidence")
    db.commit()
    c = client.post("/api/v1/campaigns", headers=auth("editor"), json={
        "name": "multi", "slug": "multi", "start_at": iso(now - timedelta(hours=1)), "end_at": iso(now + timedelta(days=5))}).json()
    r = client.post(f"/api/v1/campaigns/{c['id']}/generate", headers=auth("editor"),
                    json={"voucher_ids": [v.id], "destination_ids": [world["dest"]["id"]]})
    assert "brand_not_allowed_website" in r.json()["skipped"][0]["reasons"]


def test_generate_idempotency(client, auth, world):
    h = {**auth("editor"), "Idempotency-Key": "gen-1"}
    body = {"voucher_ids": list(world["vouchers"].values()), "destination_ids": [world["dest"]["id"]], "banner_size": None}
    r1 = client.post(f"/api/v1/campaigns/{world['campaign']['id']}/generate", headers=h, json=body)
    r2 = client.post(f"/api/v1/campaigns/{world['campaign']['id']}/generate", headers=h, json=body)
    assert r1.json() == r2.json() and len(r1.json()["created_post_ids"]) == 1


def test_post_patch_cannot_set_status(client, auth, world):
    pid = _generate(client, auth, world, banner_size=None)["created_post_ids"][0]
    p = _post(client, auth, pid)
    r = client.patch(f"/api/v1/posts/{pid}", headers=auth("editor"), json={"version": p["version"], "status": "APPROVED"})
    assert r.status_code == 422
