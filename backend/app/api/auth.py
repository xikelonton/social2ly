from __future__ import annotations

from fastapi import APIRouter, Request, Response
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, DbDep
from app.api.schemas import LoginIn, TokenOut, UserOut
from app.core.config import get_settings
from app.core.errors import AppError
from app.models import User
from app.services import auth as svc

router = APIRouter(tags=["auth"])
COOKIE = "refresh_token"
COOKIE_PATH = "/api/v1/auth"


def _set_cookie(resp: Response, token: str) -> None:
    s = get_settings()
    resp.set_cookie(COOKIE, token, max_age=s.refresh_token_days * 86400, httponly=True, secure=s.cookie_secure,
                    samesite="strict", path=COOKIE_PATH)


def _require_xhr(request: Request) -> None:
    """CSRF defense for cookie-authenticated endpoints: require a custom header (not sendable cross-site
    without CORS preflight) in addition to SameSite=Strict."""
    if request.headers.get("x-requested-with") != "XMLHttpRequest":
        raise AppError(403, "csrf_failed", "Thiếu header X-Requested-With")


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post("/auth/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, response: Response, db: Session = DbDep):
    sess = svc.login(db, body.email, body.password, _client_ip(request))
    _set_cookie(response, sess.refresh_token)
    return TokenOut(access_token=sess.access_token, expires_in=sess.expires_in)


@router.post("/auth/refresh", response_model=TokenOut)
def refresh(request: Request, response: Response, db: Session = DbDep):
    _require_xhr(request)
    sess = svc.refresh(db, request.cookies.get(COOKIE))
    _set_cookie(response, sess.refresh_token)
    return TokenOut(access_token=sess.access_token, expires_in=sess.expires_in)


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = DbDep):
    _require_xhr(request)
    svc.logout(db, request.cookies.get(COOKIE))
    response.delete_cookie(COOKIE, path=COOKIE_PATH)
    response.status_code = 204
    return response


@router.get("/me", response_model=UserOut)
def me(user: User = CurrentUser):
    return user
