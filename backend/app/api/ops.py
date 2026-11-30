"""Jobs, audit, global emergency stop, health checks."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.api.deps import READ_ROLES, DbDep, Page, pagination, require_roles
from app.api.schemas import AuditOut, GlobalStopIn, JobOut, PageOut
from app.core.config import get_settings
from app.core.errors import not_found
from app.models import AuditLog, Job, User
from app.services import audit
from app.services.settings import get_global_pause, set_global_pause

router = APIRouter(tags=["ops"])
health_router = APIRouter(tags=["health"])
READ = Depends(require_roles(*READ_ROLES))
ADMIN = Depends(require_roles("admin"))
AUDIT_READ = Depends(require_roles("analyst"))


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: int, db: Session = DbDep, _=READ):
    job = db.get(Job, job_id)
    if not job:
        raise not_found()
    return job


@router.get("/audit", response_model=PageOut[AuditOut])
def list_audit(pg: Page = Depends(pagination), object_type: str | None = Query(None, max_length=64),
               object_id: str | None = Query(None, max_length=64), action: str | None = Query(None, max_length=64),
               actor_id: int | None = None, db: Session = DbDep, _=AUDIT_READ):
    stmt = select(AuditLog)
    if object_type:
        stmt = stmt.where(AuditLog.object_type == object_type)
    if object_id:
        stmt = stmt.where(AuditLog.object_id == object_id)
    if action:
        stmt = stmt.where(AuditLog.action.startswith(action))
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    items = db.scalars(stmt.order_by(AuditLog.id.desc()).offset(pg.offset).limit(pg.page_size)).all()
    return PageOut(items=items, page=pg.page, page_size=pg.page_size, total=total)


@router.get("/settings/global-stop")
def read_global_stop(db: Session = DbDep, _=READ):
    return get_global_pause(db)


@router.put("/settings/global-stop")
def write_global_stop(body: GlobalStopIn, db: Session = DbDep, actor: User = ADMIN):
    before = get_global_pause(db)["paused"]
    set_global_pause(db, body.paused, body.reason, actor.id)
    audit.record(db, actor_id=actor.id, action="settings.global_stop", object_type="system", object_id="global_pause",
                 changes={"paused": {"from": before, "to": body.paused}}, reason=body.reason)
    db.commit()
    return get_global_pause(db)


@router.get("/system/info")
def system_info(_=READ):
    s = get_settings()
    return {"app_env": s.app_env, "version": "1.0.0", "timezone": s.tz, "demo_mode": s.app_env == "demo",
            "allowed_website_domains": sorted(s.allowed_domains)}


@health_router.get("/health/live")
def live():
    return {"status": "ok"}


@health_router.get("/health/ready")
def ready(db: Session = DbDep):
    checks = {"database": "ok", "redis": "skipped"}
    ok = True
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        checks["database"] = "error"
        ok = False
    url = get_settings().redis_url
    if url:
        try:
            import redis

            redis.Redis.from_url(url, socket_timeout=1, socket_connect_timeout=1).ping()
            checks["redis"] = "ok"
        except Exception:
            checks["redis"] = "error"
            ok = False
    return JSONResponse({"status": "ok" if ok else "degraded", "checks": checks}, status_code=200 if ok else 503)
