import socket
import threading
from datetime import timedelta

import httpx
import pytest
from sqlalchemy import select

from app.core import netguard
from app.core.db import SessionLocal, utcnow
from app.models import Job, OutboxEvent, Voucher, Website
from app.services import jobs
from app.services import vouchers as vsvc
from app.services.settings import set_global_pause
from app.services.sync import sync_website


def _offer(ext, **over):
    now = utcnow()
    d = {"id": ext, "title": f"Ưu đãi {ext}", "brand": "highlands", "conditions": "Đơn từ 2 ly",
         "source_url": "https://2ly.vn/src", "landing_url": "https://2ly.vn/landing",
         "starts_at": (now - timedelta(hours=1)).isoformat(), "expires_at": (now + timedelta(days=3)).isoformat()}
    d.update(over)
    return d


def _mock_site(db, site, items=None, pages=None, fail=None):
    site.adapter_type = "mock"
    cfg = {"mock_items": items or []}
    if pages:
        cfg = {"mock_pages": pages}
    if fail:
        cfg["mock_fail"] = fail
    site.config_json = cfg
    db.commit()


def _vouchers(db, site_id):
    db.rollback()  # end the read snapshot (InnoDB REPEATABLE READ) and expire cached objects
    return {v.external_id: v for v in db.scalars(select(Voucher).where(Voucher.website_id == site_id)).all()}


# ---------- sync ----------

def test_sync_creates_unverified_never_auto_verifies(db, sites, brand):
    site = sites["2ly.vn"]
    _mock_site(db, site, pages=[[_offer("a"), _offer("b")], [_offer("c", expires_at=None)]])
    res = sync_website(db, site.id)
    assert res["created"] == 3 and res["pages"] == 2
    vs = _vouchers(db, site.id)
    assert vs["a"].status == "unverified" and vs["a"].origin == "sync" and vs["a"].source_checked_at
    assert vs["c"].status == "pending_review"
    assert db.get(Website, site.id).last_sync_status == "succeeded"


def test_sync_skips_bad_items_and_reports(db, sites, brand):
    site = sites["2ly.vn"]
    _mock_site(db, site, items=[_offer("ok"), _offer("", title="no id"), _offer("x", brand="unknown"),
                                _offer("evil", landing_url="https://evil.com/"), _offer("ok")])
    res = sync_website(db, site.id)
    assert res["created"] == 1 and res["skipped"] == 4
    issues = {s["external_id"]: s["issues"] for s in res["skipped_items"]}
    assert "brand_unknown" in issues["x"] and "invalid" in issues["evil"] and "duplicate_in_source" in issues["ok"]


def test_source_change_after_verify_invalidates(db, sites, brand, users):
    site = sites["2ly.vn"]
    _mock_site(db, site, items=[_offer("a")])
    sync_website(db, site.id)
    v = _vouchers(db, site.id)["a"]
    vsvc.verify_voucher(db, v, db.get(Website, site.id), users["reviewer"].id, "evidence")
    db.commit()
    assert vsvc.eligibility_reasons(db, v, db.get(Website, site.id)) == []
    # Same data again → unchanged, still verified.
    assert sync_website(db, site.id)["unchanged"] == 1
    assert _vouchers(db, site.id)["a"].status == "verified"
    # Source changes conditions → new revision, verification revoked.
    _mock_site(db, db.get(Website, site.id), items=[_offer("a", conditions="Chỉ áp dụng thứ 2")])
    assert sync_website(db, site.id)["updated"] == 1
    v = _vouchers(db, site.id)["a"]
    assert v.status == "unverified" and v.current_revision == 2 and v.verified_at is None


def test_sync_failure_keeps_data_and_marks_stale(db, sites, brand, users):
    site = sites["2ly.vn"]
    _mock_site(db, site, items=[_offer("a")])
    sync_website(db, site.id)
    v = _vouchers(db, site.id)["a"]
    w = db.get(Website, site.id)
    vsvc.verify_voucher(db, v, w, users["reviewer"].id, "evidence")
    db.commit()
    _mock_site(db, w, items=[_offer("a")], fail="upstream 503")
    res = sync_website(db, site.id)
    assert res["_ok"] is False
    w = db.get(Website, site.id)
    assert w.last_sync_status == "failed" and "503" in w.last_sync_error
    v = _vouchers(db, site.id)["a"]
    assert v.status == "verified"  # data kept
    later = utcnow() + timedelta(hours=25)
    assert "stale_source" in vsvc.eligibility_reasons(db, v, w, now=later)


def test_json_api_adapter_with_secret_ref(db, sites, brand, monkeypatch):
    monkeypatch.setenv("SOURCE_API_2LY", "tok-123")
    monkeypatch.setattr(netguard.socket, "getaddrinfo",
                        lambda h, p, proto=0: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("104.21.1.1", p))])
    site = sites["2ly.vn"]
    site.adapter_type = "json_api"
    site.config_json = {"endpoint": "https://2ly.vn/api/vouchers", "items_path": "data",
                        "next_cursor_path": "next", "secret_ref": "SOURCE_API_2LY"}
    db.commit()
    seen = []

    def handler(req):
        seen.append((str(req.url), req.headers.get("authorization")))
        if "cursor=p2" in str(req.url):
            return httpx.Response(200, json={"data": [_offer("b")], "next": None})
        return httpx.Response(200, json={"data": [_offer("a")], "next": "p2"})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    res = sync_website(db, site.id, http_client=client)
    assert res["created"] == 2
    assert seen[0][1] == "Bearer tok-123" and "cursor=p2" in seen[1][0]


def test_json_api_missing_secret_fails_closed(db, sites, brand, monkeypatch):
    monkeypatch.delenv("SOURCE_API_2LY", raising=False)
    site = sites["2ly.vn"]
    site.adapter_type = "json_api"
    site.config_json = {"endpoint": "https://2ly.vn/api", "secret_ref": "SOURCE_API_2LY"}
    db.commit()
    res = sync_website(db, site.id)
    assert res["_ok"] is False and "SOURCE_API_2LY" in res["error"] and "tok" not in res["error"]


def test_json_api_endpoint_outside_allowlist_blocked(db, sites, brand):
    site = sites["2ly.vn"]
    site.adapter_type = "json_api"
    site.config_json = {"endpoint": "https://169.254.169.254/latest/meta-data"}
    db.commit()
    res = sync_website(db, site.id)
    assert res["_ok"] is False and db.get(Website, site.id).last_sync_status == "failed"


# ---------- eligibility ----------

def _verified(db, sites, brand, users, **over):
    w = sites["2ly.vn"]
    now = utcnow()
    data = vsvc.VoucherInput(brand_id=brand.id, title="T", external_id=over.pop("ext", "e1"), conditions="c",
                             source_url="https://2ly.vn/s", landing_url="https://2ly.vn/l",
                             starts_at=now - timedelta(hours=1), expires_at=now + timedelta(days=1), **over)
    v = vsvc.create_voucher(db, w, brand, data, users["editor"].id)
    vsvc.verify_voucher(db, v, w, users["reviewer"].id, "evidence")
    db.commit()
    return v, w


def test_eligibility_expiry_disabled_site_global_pause(db, sites, brand, users):
    v, w = _verified(db, sites, brand, users)
    assert vsvc.eligibility_reasons(db, v, w) == []
    assert "expired" in vsvc.eligibility_reasons(db, v, w, now=utcnow() + timedelta(days=2))
    w.enabled = False
    db.commit()
    assert "website_disabled" in vsvc.eligibility_reasons(db, v, w)
    w.enabled = True
    set_global_pause(db, True, "incident", users["admin"].id)
    db.commit()
    assert "global_pause" in vsvc.eligibility_reasons(db, v, w)


def test_expire_due_job(db, sites, brand, users):
    v, w = _verified(db, sites, brand, users)
    assert vsvc.expire_due(db, now=utcnow() + timedelta(days=2)) == 1
    db.commit()
    db.expire_all()
    assert db.get(Voucher, v.id).status == "expired"


def test_demo_voucher_never_publishable_outside_tests(db, sites, brand, users, monkeypatch):
    v, w = _verified(db, sites, brand, users)
    v.is_demo = True
    from app.core import config

    monkeypatch.setattr(config.get_settings(), "app_env", "demo")
    assert "demo_never_published" in vsvc.eligibility_reasons(db, v, w)
    monkeypatch.setattr(config.get_settings(), "app_env", "production")
    assert "demo_data" in vsvc.eligibility_reasons(db, v, w)


def test_seed_demo_refused_in_production(monkeypatch):
    from app import cli
    from app.core import config

    monkeypatch.setattr(config.get_settings(), "app_env", "production")
    assert cli.seed_demo() == 2


def test_seed_demo_marks_is_demo(db, sites, brand):
    from app import cli

    assert cli.seed_demo() == 0
    vs = _vouchers(db, sites["2ly.vn"].id)
    assert len(vs) == 3 and all(v.is_demo and "không xuất bản" in v.title for v in vs.values())


# ---------- jobs / outbox ----------

def test_sync_endpoint_enqueues_job_via_outbox_and_worker_runs_it(client, auth, db, sites, brand):
    site = sites["2ly.vn"]
    _mock_site(db, site, items=[_offer("a")])
    r = client.post(f"/api/v1/websites/{site.id}/sync", headers=auth("editor"))
    assert r.status_code == 202 and r.json()["status"] == "queued"
    job_id = r.json()["id"]
    assert client.post(f"/api/v1/websites/{site.id}/sync", headers=auth("editor")).json()["code"] == "sync_in_progress"
    ev = db.scalar(select(OutboxEvent).where(OutboxEvent.aggregate_id == str(job_id)))
    assert ev.state == "pending" and ev.payload_json == {"job_id": job_id}  # only id, no token

    sent = []
    assert jobs.dispatch_pending(db, sent.append) == 1 and sent == [job_id]
    assert jobs.run_job(SessionLocal, job_id) == "succeeded"
    assert jobs.run_job(SessionLocal, job_id) == "skipped"  # second delivery is a no-op
    j = client.get(f"/api/v1/jobs/{job_id}", headers=auth("analyst")).json()
    assert j["status"] == "succeeded" and j["result_json"]["created"] == 1


def test_dispatch_failure_backs_off(db, sites):
    from app.services.jobs import enqueue_job

    job = enqueue_job(db, "website_sync", {"website_id": sites["2ly.vn"].id}, None)
    db.commit()

    def boom(_):
        raise ConnectionError("broker down")

    assert jobs.dispatch_pending(db, boom) == 0
    db.expire_all()
    ev = db.scalar(select(OutboxEvent).where(OutboxEvent.aggregate_id == str(job.id)))
    assert ev.state == "pending" and ev.attempts == 1 and ev.next_attempt_at > utcnow()


def test_two_workers_claim_job_once(db, sites):
    from app.services.jobs import enqueue_job

    job = enqueue_job(db, "noop_test", {}, None)
    db.commit()
    results = []
    barrier = threading.Barrier(2)

    def worker():
        s = SessionLocal()
        try:
            barrier.wait()
            results.append(jobs.claim_job(s, job.id))
        finally:
            s.close()

    threads = [threading.Thread(target=worker) for _ in range(2)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(results) == [False, True]
    db.expire_all()
    assert db.get(Job, job.id).status == "running"


# ---------- CSV import ----------

CSV_HEADER = "website_domain,brand_slug,external_id,title,conditions,source_url,landing_url,starts_at,expires_at\n"


def _csv(*rows):
    return (CSV_HEADER + "".join(rows)).encode("utf-8")


def _row(ext, exp=None, domain="2ly.vn", brand="highlands", landing="https://2ly.vn/l"):
    exp = exp or (utcnow() + timedelta(days=5)).isoformat()
    return f"{domain},{brand},{ext},Ưu đãi {ext},Đơn từ 2 ly,https://2ly.vn/s,{landing},,{exp}\n"


def test_csv_preview_reports_row_errors(client, auth, sites, brand):
    content = _csv(_row("a"), _row("b", exp="2026-12-01T10:00:00"), _row("c", domain="nope.vn"),
                   _row("a"), _row("d", landing="https://evil.com/"), _row("e", brand="ghost"))
    r = client.post("/api/v1/vouchers/import?mode=preview", headers=auth("editor"),
                    files={"file": ("v.csv", content, "text/csv")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["summary"]["valid"] == 1 and body["summary"]["invalid"] == 5
    by_line = {row["line"]: row for row in body["rows"]}
    assert by_line[3]["errors"][0]["code"] == "invalid_datetime"
    assert by_line[4]["errors"][0]["field"] == "website_domain"
    assert by_line[5]["errors"][0]["code"] == "duplicate_in_file"
    assert by_line[6]["errors"][0]["code"] == "host_not_allowed"


def test_csv_commit_all_or_nothing_then_update(client, auth, db, sites, brand):
    h = {**auth("editor"), "Idempotency-Key": "imp-1"}
    bad = _csv(_row("a"), _row("b", exp="bad"))
    r = client.post("/api/v1/vouchers/import?mode=commit", headers=h, files={"file": ("v.csv", bad, "text/csv")})
    assert r.status_code == 422 and r.json()["code"] == "csv_has_errors"
    assert _vouchers(db, sites["2ly.vn"].id) == {}

    exp_b = (utcnow() + timedelta(days=5)).replace(microsecond=0).isoformat()
    good = _csv(_row("a"), _row("b", exp=exp_b))
    h = {**auth("editor"), "Idempotency-Key": "imp-2"}
    r = client.post("/api/v1/vouchers/import?mode=commit", headers=h, files={"file": ("v.csv", good, "text/csv")})
    assert r.status_code == 200 and len(r.json()["created_ids"]) == 2
    r2 = client.post("/api/v1/vouchers/import?mode=commit", headers=h, files={"file": ("v.csv", good, "text/csv")})
    assert r2.json() == r.json()  # idempotent replay
    vs = _vouchers(db, sites["2ly.vn"].id)
    assert {v.origin for v in vs.values()} == {"csv"} and {v.status for v in vs.values()} == {"unverified"}

    changed = _csv(_row("a", exp=(utcnow() + timedelta(days=9)).isoformat()), _row("b", exp=exp_b))
    r = client.post("/api/v1/vouchers/import?mode=preview", headers=auth("editor"),
                    files={"file": ("v.csv", changed, "text/csv")})
    assert [x["action"] for x in r.json()["rows"]] == ["update", "unchanged"]


def test_csv_header_and_formula_like_values(client, auth, sites, brand):
    r = client.post("/api/v1/vouchers/import", headers=auth("editor"),
                    files={"file": ("v.csv", b"foo,bar\n1,2\n", "text/csv")})
    assert r.status_code == 422 and r.json()["code"] == "csv_header"


@pytest.mark.parametrize("role", ["analyst", "operator", "reviewer"])
def test_csv_import_forbidden_for_non_editors(client, auth, role):
    r = client.post("/api/v1/vouchers/import", headers=auth(role), files={"file": ("v.csv", b"x", "text/csv")})
    assert r.status_code == 403
