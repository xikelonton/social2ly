import pytest

from tests.conftest import PASSWORD, make_user

XHR = {"X-Requested-With": "XMLHttpRequest"}


def test_login_me_and_error_envelope(client, users):
    r = client.get("/api/v1/me")
    assert r.status_code == 401
    body = r.json()
    assert set(body) == {"code", "message", "request_id", "details"} and body["code"] == "unauthenticated"
    assert body["request_id"] == r.headers["X-Request-ID"]

    r = client.post("/api/v1/auth/login", json={"email": "EDITOR@example.com", "password": PASSWORD})
    assert r.status_code == 200
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api/v1/auth" in cookie
    me = client.get("/api/v1/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"}).json()
    assert me["email"] == "editor@example.com" and me["roles"] == ["editor"]
    assert "password_hash" not in me


def test_wrong_password_and_inactive_user(client, db, users):
    assert client.post("/api/v1/auth/login", json={"email": "editor@example.com", "password": "nope"}).status_code == 401
    make_user(db, "off@example.com", ["editor"], active=False)
    assert client.post("/api/v1/auth/login", json={"email": "off@example.com", "password": PASSWORD}).status_code == 401


def test_login_rate_limit(client, users):
    codes = [client.post("/api/v1/auth/login", json={"email": "editor@example.com", "password": "bad"}).status_code
             for _ in range(11)]
    assert codes[:10] == [401] * 10 and codes[10] == 429


def test_refresh_rotation_and_reuse_detection(client, users):
    client.post("/api/v1/auth/login", json={"email": "editor@example.com", "password": PASSWORD})
    old = client.cookies.get("refresh_token")
    assert client.post("/api/v1/auth/refresh").status_code == 403  # missing CSRF header
    r = client.post("/api/v1/auth/refresh", headers=XHR)
    assert r.status_code == 200 and r.json()["access_token"]
    new = client.cookies.get("refresh_token")
    assert new and new != old
    # Replaying the rotated token revokes the whole family, including the new one.
    client.cookies.set("refresh_token", old, path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh", headers=XHR).status_code == 401
    client.cookies.set("refresh_token", new, path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh", headers=XHR).status_code == 401


def test_logout_revokes_refresh(client, users):
    client.post("/api/v1/auth/login", json={"email": "editor@example.com", "password": PASSWORD})
    token = client.cookies.get("refresh_token")
    assert client.post("/api/v1/auth/logout", headers=XHR).status_code == 204
    client.cookies.set("refresh_token", token, path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh", headers=XHR).status_code == 401


def test_invalid_jwt_rejected(client, users):
    assert client.get("/api/v1/me", headers={"Authorization": "Bearer abc.def.ghi"}).status_code == 401


@pytest.mark.parametrize("role,method,path,expected", [
    ("analyst", "post", "/api/v1/brands", 403),
    ("operator", "post", "/api/v1/brands", 403),
    ("editor", "post", "/api/v1/websites", 403),
    ("reviewer", "get", "/api/v1/users", 403),
    ("editor", "put", "/api/v1/settings/global-stop", 403),
    ("operator", "get", "/api/v1/audit", 403),
    ("analyst", "get", "/api/v1/audit", 200),
    ("analyst", "get", "/api/v1/vouchers", 200),
    ("admin", "get", "/api/v1/users", 200),
])
def test_rbac_matrix(client, auth, role, method, path, expected):
    body = {"slug": "x", "name": "x"} if path.endswith("brands") else (
        {"paused": True, "reason": "test"} if "global-stop" in path else
        {"domain": "2ly.vn", "base_url": "https://2ly.vn/"})
    kwargs = {"json": body} if method in ("post", "put") else {}
    r = getattr(client, method)(path, headers=auth(role), **kwargs)
    assert r.status_code == expected, r.text


def test_admin_user_management(client, auth, users):
    h = auth("admin")
    r = client.post("/api/v1/users", headers=h, json={"email": "multi@example.com", "password": "x" * 12,
                                                     "roles": ["editor", "reviewer"]})
    assert r.status_code == 201 and r.json()["roles"] == ["editor", "reviewer"]
    uid, ver = r.json()["id"], r.json()["version"]
    assert client.post("/api/v1/users", headers=h, json={"email": "multi@example.com", "password": "x" * 12,
                                                         "roles": ["editor"]}).status_code == 409
    r = client.patch(f"/api/v1/users/{uid}", headers=h, json={"version": ver, "roles": ["analyst"]})
    assert r.status_code == 200 and r.json()["roles"] == ["analyst"] and r.json()["version"] == ver + 1
    assert client.patch(f"/api/v1/users/{uid}", headers=h, json={"version": ver, "active": False}).status_code == 409
    me = client.get("/api/v1/me", headers=h).json()
    r = client.patch(f"/api/v1/users/{me['id']}", headers=h, json={"version": me["version"], "roles": ["editor"]})
    assert r.status_code == 422 and r.json()["code"] == "self_lockout"


def test_deactivated_user_token_stops_working(client, auth, users, db):
    h = auth("editor")
    assert client.get("/api/v1/me", headers=h).status_code == 200
    admin = auth("admin")
    u = client.get(f"/api/v1/users/{users['editor'].id}", headers=admin).json()
    client.patch(f"/api/v1/users/{u['id']}", headers=admin, json={"version": u["version"], "active": False})
    assert client.get("/api/v1/me", headers=h).status_code == 401


def test_audit_never_contains_password(client, auth, users):
    h = auth("admin")
    client.post("/api/v1/users", headers=h, json={"email": "p@example.com", "password": "super-secret-pass-123",
                                                 "roles": ["editor"]})
    r = client.get("/api/v1/audit?page_size=100", headers=h)
    assert "super-secret-pass-123" not in r.text


def test_health(client):
    assert client.get("/health/live").json() == {"status": "ok"}
    r = client.get("/health/ready")
    assert r.status_code == 200 and r.json()["checks"]["database"] == "ok"
