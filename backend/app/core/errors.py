"""Uniform error envelope: {code, message, request_id, details} (spec §7)."""
from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.orm.exc import StaleDataError

log = logging.getLogger("app.errors")

_DEFAULT_CODES = {
    400: "bad_request",
    401: "unauthenticated",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    413: "payload_too_large",
    422: "invalid",
    429: "rate_limited",
}


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str, details: Any = None, headers: dict | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.headers = headers


def not_found(what: str = "Không tìm thấy") -> AppError:
    return AppError(404, "not_found", what)


def conflict(message: str, code: str = "conflict", details: Any = None) -> AppError:
    return AppError(409, code, message, details)


def invalid(message: str, code: str = "invalid", details: Any = None) -> AppError:
    return AppError(422, code, message, details)


def forbidden(message: str = "Không có quyền thực hiện thao tác này") -> AppError:
    return AppError(403, "forbidden", message)


def _rid(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)


def _body(request: Request, code: str, message: str, details: Any = None) -> dict:
    return {"code": code, "message": message, "request_id": _rid(request), "details": details}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError):
        return JSONResponse(_body(request, exc.code, exc.message, exc.details), status_code=exc.status, headers=exc.headers)

    @app.exception_handler(HTTPException)
    async def _http_error(request: Request, exc: HTTPException):
        code = _DEFAULT_CODES.get(exc.status_code, "error")
        msg = exc.detail if isinstance(exc.detail, str) else code
        return JSONResponse(_body(request, code, msg), status_code=exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError):
        # Do not echo raw input values back (may contain secrets).
        details = [{"loc": list(e.get("loc", [])), "msg": e.get("msg"), "type": e.get("type")} for e in exc.errors()]
        return JSONResponse(_body(request, "invalid", "Dữ liệu không hợp lệ", details), status_code=422)

    @app.exception_handler(StaleDataError)
    async def _stale(request: Request, exc: StaleDataError):
        return JSONResponse(_body(request, "version_conflict", "Dữ liệu đã bị thay đổi bởi người khác, hãy tải lại"), status_code=409)

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception):
        log.exception("unhandled error request_id=%s", _rid(request))
        return JSONResponse(_body(request, "internal_error", "Lỗi hệ thống"), status_code=500)
