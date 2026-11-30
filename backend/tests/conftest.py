from __future__ import annotations

import os
import tempfile
from datetime import timedelta
from pathlib import Path

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("COOKIE_SECURE", "false")
os.environ.setdefault("REDIS_URL", "")
_TMP = Path(tempfile.mkdtemp(prefix="hubtest-"))
os.environ.setdefault("DATABASE_URL", f"sqlite:///{(_TMP / 'test.db').as_posix()}")
os.environ.setdefault("ANALYTICS_CACHE_SECONDS", "0")
os.environ.setdefault("MEDIA_DIR", str(_TMP / "media"))
os.environ.setdefault("APP_BASE_URL", "https://social.2ly.vn")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import delete, text  # noqa: E402

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.db import Base, SessionLocal, get_engine, utcnow  # noqa: E402
from app.core.ratelimit import reset_limiter  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.models import Brand, User, UserRole, Website  # noqa: E402

BACKEND = Path(__file__).resolve().parents[1]
PASSWORD = "correct-horse-battery-staple"
DOMAINS = ("2ly.vn", "voucher-highlands.com.vn", "voucherhighlands.com.vn")


def alembic_cfg(url: str) -> Config:
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    cfg.set_main_option("sqlalchemy.url", url)
    return cfg


@pytest.fixture(scope="session", autouse=True)
def _schema():
    url = get_settings().database_url
    command.upgrade(alembic_cfg(url), "head")  # schema comes from real migrations, not create_all
    get_engine()
    yield


def _flush_rate_limits() -> None:
    url = get_settings().redis_url
    if url:
        import redis

        r = redis.Redis.from_url(url)
        for k in r.scan_iter("rl:*"):
            r.delete(k)


@pytest.fixture(autouse=True)
def _clean():
    reset_limiter()
    _flush_rate_limits()
    yield
    engine = get_engine()
    with engine.begin() as conn:
        mysql = conn.dialect.name in ("mysql", "mariadb")
        if mysql:  # self-referencing FKs (websites.canonical_website_id) are checked row by row on InnoDB
            conn.execute(text("SET FOREIGN_KEY_CHECKS=0"))
        for table in reversed(Base.metadata.sorted_tables):
            conn.execute(delete(table))
        if mysql:
            conn.execute(text("SET FOREIGN_KEY_CHECKS=1"))


@pytest.fixture
def db():
    s = SessionLocal()
    try:
        yield s
    finally:
        s.close()


@pytest.fixture
def client():
    from app.main import app

    with TestClient(app) as c:
        yield c


def make_user(db, email: str, roles: list[str], active: bool = True) -> User:
    u = User(email=email, full_name=email.split("@")[0], password_hash=hash_password(PASSWORD), active=active)
    u.role_rows = [UserRole(role=r) for r in roles]
    db.add(u)
    db.commit()
    return u


@pytest.fixture
def users(db):
    return {
        r: make_user(db, f"{r}@example.com", [r])
        for r in ("admin", "editor", "reviewer", "operator", "analyst")
    }


def login(client, email: str, password: str = PASSWORD) -> dict:
    r = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def auth(client, users):
    cache: dict[str, dict] = {}

    def _h(role: str) -> dict:
        if role not in cache:
            cache[role] = login(client, f"{role}@example.com")
        return cache[role]

    return _h


@pytest.fixture
def sites(db):
    out = {}
    for i, d in enumerate(DOMAINS):
        w = Website(domain=d, name=d, base_url=f"https://{d}/", weight=[60, 20, 20][i], adapter_type="manual",
                    config_json={})
        db.add(w)
        out[d] = w
    db.commit()
    return out


@pytest.fixture
def brand(db):
    b = Brand(slug="highlands", name="Highlands Coffee", default_commission_amount=1500)
    db.add(b)
    db.commit()
    return b


def iso(dt) -> str:
    return dt.isoformat()


def future(days: float = 1):
    return utcnow() + timedelta(days=days)


def voucher_payload(website_id: int, brand_id: int, **over) -> dict:
    now = utcnow()
    data = {
        "website_id": website_id, "brand_id": brand_id, "external_id": "t-001", "title": "Ưu đãi test",
        "conditions": "Áp dụng đơn từ 2 ly", "source_url": "https://2ly.vn/highlands",
        "landing_url": "https://2ly.vn/highlands-coffee", "starts_at": iso(now - timedelta(hours=1)),
        "expires_at": iso(now + timedelta(days=2)),
    }
    data.update(over)
    return data
