"""Pilot-scale performance check (spec §13): 3 websites, 50 destinations, 1,000 vouchers, 10,000 posts;
API list p95 < 500 ms with 10 concurrent admins (excluding providers).

SAFETY: refuses to run unless APP_ENV=test and the database name contains "test" (it TRUNCATES data).
Synthetic rows are flagged is_demo / titled "PERF" and only ever live in the throwaway test database.

    docker compose -f compose.test.yaml run --rm tests python scripts/perf_check.py
"""
from __future__ import annotations

import os
import statistics
import subprocess
import sys
import threading
import time
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx  # noqa: E402
from sqlalchemy import delete, insert, text  # noqa: E402

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.db import Base, get_engine, utcnow  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.models import (  # noqa: E402
    AffiliateOrder,
    Brand,
    Campaign,
    ClickEvent,
    Destination,
    Post,
    TrackingLink,
    User,
    UserRole,
    Voucher,
    Website,
)

N_VOUCHERS, N_DEST, N_POSTS, N_CLICKS, N_ORDERS = 1000, 50, 10000, 50000, 2000
CONCURRENCY, ROUNDS = 10, 20
TARGET_P95_MS = 500
PORT = 8765


def guard() -> None:
    s = get_settings()
    if s.app_env != "test" or "test" not in s.database_url.rsplit("/", 1)[-1]:
        sys.exit("Refusing: perf_check only runs with APP_ENV=test against a *test* database")


def migrate_and_reset() -> None:
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    command.upgrade(cfg, "head")
    with get_engine().begin() as c:
        if c.dialect.name in ("mysql", "mariadb"):
            c.execute(text("SET FOREIGN_KEY_CHECKS=0"))
        for t in reversed(Base.metadata.sorted_tables):
            c.execute(delete(t))
        if c.dialect.name in ("mysql", "mariadb"):
            c.execute(text("SET FOREIGN_KEY_CHECKS=1"))


def seed() -> None:
    now = utcnow()
    eng = get_engine()
    with eng.begin() as c:
        c.execute(insert(User), [{"id": 1, "email": "perf-admin@example.com", "full_name": "perf",
                                  "password_hash": hash_password("perf-password-123"), "active": True,
                                  "version": 1, "created_at": now, "updated_at": now}])
        c.execute(insert(UserRole), [{"user_id": 1, "role": "admin"}])
        c.execute(insert(Website), [{"id": i + 1, "domain": d, "name": d, "base_url": f"https://{d}/", "timezone": "Asia/Ho_Chi_Minh",
                                     "adapter_type": "manual", "config_json": {}, "enabled": True, "weight": w, "notes": "",
                                     "version": 1, "created_at": now, "updated_at": now}
                                    for i, (d, w) in enumerate([("2ly.vn", 60), ("voucher-highlands.com.vn", 20),
                                                                ("voucherhighlands.com.vn", 20)])])
        c.execute(insert(Brand), [{"id": 1, "slug": "perf-brand", "name": "PERF brand", "assets_json": {}, "currency": "VND",
                                   "version": 1, "created_at": now, "updated_at": now}])
        c.execute(insert(Voucher), [{
            "id": i + 1, "website_id": i % 3 + 1, "brand_id": 1, "external_id": f"perf-{i}", "offer_key": f"perf:{i}",
            "title": f"PERF voucher {i}", "description": "", "conditions": "perf", "source_url": "https://2ly.vn/",
            "landing_url": "https://2ly.vn/", "starts_at": now - timedelta(days=1), "expires_at": now + timedelta(days=30),
            "status": "verified", "verified_at": now, "verified_by": 1, "evidence_ref": "perf", "commission_amount": None,
            "currency": "VND", "origin": "manual", "is_demo": True, "current_revision": 1, "version": 1,
            "created_at": now, "updated_at": now} for i in range(N_VOUCHERS)])
        c.execute(insert(Destination), [{
            "id": i + 1, "channel": "facebook_group", "external_id": f"perfgroup{i}", "name": f"PERF group {i}",
            "url": f"https://www.facebook.com/groups/perfgroup{i}", "enabled": True, "timezone": "Asia/Ho_Chi_Minh",
            "permission_status": "allowed", "allows_affiliate": True, "rules_text": "perf", "max_posts_per_window": 5,
            "window_minutes": 1440, "dedup_window_days": 7, "use_redirect": True, "allowed_brand_slugs": [], "notes": "",
            "version": 1, "created_at": now, "updated_at": now} for i in range(N_DEST)])
        c.execute(insert(Campaign), [{"id": 1, "name": "PERF", "slug": "perf", "start_at": now - timedelta(days=60),
                                      "end_at": now + timedelta(days=60), "status": "active", "allocation_json": {},
                                      "audience": "", "currency": "VND", "notes": "", "version": 1, "created_at": now,
                                      "updated_at": now}])
        statuses = ["DRAFT", "IN_REVIEW", "APPROVED", "SCHEDULED", "MANUAL_REPORTED", "PUBLISHED", "CANCELLED", "EXPIRED"]
        posts = []
        for i in range(N_POSTS):
            st = statuses[i % len(statuses)]
            posts.append({"id": i + 1, "campaign_id": 1, "voucher_id": i % N_VOUCHERS + 1, "voucher_revision": 1,
                          "offer_key": f"perf:{i % N_VOUCHERS}", "destination_id": i % N_DEST + 1,
                          "website_id": (i % N_VOUCHERS) % 3 + 1, "content_type": "offer",
                          "scheduled_at": now + timedelta(minutes=(i % 2000) * 30 - 30000), "headline": f"PERF {i}",
                          "body": "PERF body " * 20, "link_url": "https://2ly.vn/", "content_hash": f"{i:064d}",
                          "status": st, "idempotency_key": f"perf-{i}", "version": 1, "created_by": 1,
                          "published_at": now - timedelta(days=i % 30) if st in ("PUBLISHED", "MANUAL_REPORTED") else None,
                          "created_at": now, "updated_at": now})
        for chunk in range(0, len(posts), 2000):
            c.execute(insert(Post), posts[chunk:chunk + 2000])
        c.execute(insert(TrackingLink), [{"id": i + 1, "opaque_slug": f"perf{i:08d}", "post_id": i + 1,
                                          "validated_target": "https://2ly.vn/", "utm_json": {}, "enabled": True,
                                          "created_at": now, "updated_at": now} for i in range(N_POSTS)])
        clicks = [{"tracking_link_id": i % N_POSTS + 1, "occurred_at": now - timedelta(minutes=i % 40000),
                   "bot_flag": i % 10 == 0, "coarse_device": "mobile"} for i in range(N_CLICKS)]
        for chunk in range(0, len(clicks), 5000):
            c.execute(insert(ClickEvent), clicks[chunk:chunk + 5000])
        c.execute(insert(AffiliateOrder), [{
            "provider": "perf", "external_order_id": f"perf-{i}", "subid": str(i % N_POSTS + 1), "post_id": i % N_POSTS + 1,
            "website_id": i % 3 + 1, "status": ["approved", "pending", "rejected"][i % 3], "commission": 1500,
            "currency": "VND", "occurred_at": now - timedelta(hours=i % 600), "source": "csv", "is_demo": True,
            "created_at": now, "updated_at": now} for i in range(N_ORDERS)])


ENDPOINTS = [
    "/api/v1/vouchers?page_size=100", "/api/v1/vouchers?status=verified&page=5&page_size=100",
    "/api/v1/posts?page_size=100", "/api/v1/posts?status=SCHEDULED&page_size=100",
    "/api/v1/destinations?page_size=100", "/api/v1/websites", "/api/v1/campaigns",
    "/api/v1/audit?page_size=100", "/api/v1/assistant/queue", "/api/v1/notifications?page_size=50",
    "/api/v1/analytics/summary", "/api/v1/analytics/websites", "/api/v1/analytics/destinations",
    "/api/v1/analytics/posts", "/api/v1/affiliate/orders?page_size=100",
]


def measure(base: str) -> dict[str, list[float]]:
    tok = httpx.post(f"{base}/api/v1/auth/login", json={"email": "perf-admin@example.com",
                                                        "password": "perf-password-123"}).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    start = (utcnow() - timedelta(days=3)).isoformat()
    end = (utcnow() + timedelta(days=4)).isoformat()
    eps = ENDPOINTS + [f"/api/v1/calendar?start={httpx.QueryParams({'s': start})['s']}&end={end}".replace("+", "%2B")]
    results: dict[str, list[float]] = {e: [] for e in eps}
    lock = threading.Lock()

    def worker(seed: int) -> None:
        with httpx.Client(base_url=base, headers=h, timeout=60) as c:
            for r in range(ROUNDS):
                ep = eps[(seed + r) % len(eps)]
                t = time.perf_counter()
                resp = c.get(ep)
                dt = (time.perf_counter() - t) * 1000
                if resp.status_code != 200:
                    print("ERR", ep, resp.status_code, resp.text[:200])
                with lock:
                    results[ep].append(dt)

    for ep in eps:  # warm-up
        httpx.get(base + ep, headers=h, timeout=60)
    threads = [threading.Thread(target=worker, args=(i,)) for i in range(CONCURRENCY)]
    t0 = time.perf_counter()
    [t.start() for t in threads]
    [t.join() for t in threads]
    print(f"total wall {time.perf_counter() - t0:.1f}s, {CONCURRENCY} concurrent clients x {ROUNDS} requests")
    return results


def p95(xs: list[float]) -> float:
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(round(0.95 * (len(xs) - 1))))] if xs else 0.0


def main() -> int:
    guard()
    migrate_and_reset()
    t = time.perf_counter()
    seed()
    print(f"seeded in {time.perf_counter() - t:.1f}s: {N_VOUCHERS} vouchers, {N_DEST} destinations, {N_POSTS} posts, "
          f"{N_CLICKS} clicks, {N_ORDERS} orders")
    env = {**os.environ, "ANALYTICS_CACHE_SECONDS": "60"}  # production default
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn"  # noqa: S603 - fixed argv, no user input
                            , "app.main:app", "--port", str(PORT), "--workers", "3",
                             "--log-level", "warning"], env=env, cwd=str(Path(__file__).resolve().parents[1]))
    base = f"http://127.0.0.1:{PORT}"
    try:
        for _ in range(60):
            try:
                if httpx.get(base + "/health/live", timeout=1).status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.5)
        res = measure(base)
    finally:
        proc.terminate()
        proc.wait(10)
    all_ms = [x for v in res.values() for x in v]
    fails = 0
    print(f"{'endpoint':70} {'n':>3} {'p50':>7} {'p95':>7}")
    for ep, xs in sorted(res.items(), key=lambda kv: -p95(kv[1])):
        mark = "" if p95(xs) < TARGET_P95_MS else "  <-- over target"
        fails += bool(mark)
        print(f"{ep[:70]:70} {len(xs):>3} {statistics.median(xs) if xs else 0:7.0f} {p95(xs):7.0f}{mark}")
    print(f"OVERALL p95 {p95(all_ms):.0f} ms (target < {TARGET_P95_MS} ms); endpoints over target: {fails}")
    return 0 if fails == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
