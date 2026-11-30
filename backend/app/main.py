from __future__ import annotations

import re
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api import analytics, auth, brands, content, ops, users, vouchers, websites
from app.core.config import get_settings
from app.core.context import configure_logging, reset_request_id, set_request_id
from app.core.errors import install_error_handlers

API_PREFIX = "/api/v1"
_RID = re.compile(r"^[A-Za-z0-9._-]{8,64}$")


def create_app() -> FastAPI:
    s = get_settings()
    configure_logging()
    app = FastAPI(
        title="2ly Social Marketing Hub API",
        version="1.0.0",
        openapi_url=f"{API_PREFIX}/openapi.json",
        docs_url=f"{API_PREFIX}/docs" if not s.is_production else None,
        redoc_url=None,
    )
    if s.cors_list:
        app.add_middleware(
            CORSMiddleware, allow_origins=s.cors_list, allow_credentials=True,
            allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
            allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Requested-With", "X-Request-ID"],
        )

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        incoming = request.headers.get("x-request-id", "")
        rid = incoming if _RID.match(incoming) else uuid.uuid4().hex
        request.state.request_id = rid
        token = set_request_id(rid)
        try:
            response = await call_next(request)
        finally:
            reset_request_id(token)
        response.headers["X-Request-ID"] = rid
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Cache-Control", "no-store")
        return response

    install_error_handlers(app)
    for r in (auth.router, users.router, websites.router, brands.router, vouchers.router, content.router, analytics.router,
              ops.router):
        app.include_router(r, prefix=API_PREFIX)
    app.include_router(ops.health_router)
    app.include_router(content.public_router)
    app.include_router(analytics.webhook_router, prefix=API_PREFIX)
    app.include_router(ops.health_router, prefix=API_PREFIX, include_in_schema=False)
    return app


app = create_app()
