"""M4 routers: analytics, recommendations, CSV export, affiliate import/sync, signed affiliate webhooks."""
from __future__ import annotations

from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, File, Header, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import AwareDatetime, BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import DbDep, Page, pagination, require_roles
from app.core.cache import cached
from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import invalid
from app.models import AffiliateOrder, AffiliateOrderEvent, User
from app.services import affiliate as asvc
from app.services import analytics as an
from app.services import idempotency
from app.services.jobs import enqueue_job

router = APIRouter(tags=["analytics"])
webhook_router = APIRouter(tags=["webhooks"])
ANALYST = Depends(require_roles("analyst"))
FIN = Depends(require_roles("analyst", "editor"))


def _ttl() -> int:
    return get_settings().analytics_cache_seconds


def _range(start, end):
    end = end or utcnow()
    if not start:  # round the default window to the minute so the cache can be reused
        end = end.replace(second=0, microsecond=0) + timedelta(minutes=1)  # round UP: never drop recent events
    start = start or end - timedelta(days=30)
    if end <= start or (end - start).days > 400:
        raise invalid("Khoảng thời gian 1-400 ngày")
    return start, end


@router.get("/analytics/summary")
def analytics_summary(start: AwareDatetime | None = None, end: AwareDatetime | None = None, website_id: int | None = None,
                      channel: str | None = None, campaign_id: int | None = None, db: Session = DbDep, _=ANALYST):
    s, e = _range(start, end)
    params = {"s": s, "e": e, "w": website_id, "ch": channel, "c": campaign_id}
    return cached("summary", params, _ttl(), lambda: an.summary(db, s, e, website_id=website_id, channel=channel,
                                                                 campaign_id=campaign_id))


@router.get("/analytics/{by}")
def analytics_breakdown(by: Literal["posts", "websites", "destinations"], start: AwareDatetime | None = None,
                        end: AwareDatetime | None = None, website_id: int | None = None, channel: str | None = None,
                        campaign_id: int | None = None, limit: int = Query(200, ge=1, le=2000), db: Session = DbDep,
                        _=ANALYST):
    s, e = _range(start, end)
    params = {"by": by, "s": s, "e": e, "w": website_id, "ch": channel, "c": campaign_id, "l": limit}
    return cached("breakdown", params, _ttl(), lambda: {"items": an.breakdown(
        db, s, e, by, limit=limit, website_id=website_id, channel=channel, campaign_id=campaign_id)})


@router.get("/analytics-recommendations")
def analytics_recommendations(start: AwareDatetime | None = None, end: AwareDatetime | None = None,
                              campaign_id: int | None = None, db: Session = DbDep, _=ANALYST):
    s, e = _range(start, end)
    return an.recommendations(db, s, e, campaign_id)


@router.get("/analytics-export")
def analytics_export(kind: Literal["posts", "websites", "destinations", "orders"], start: AwareDatetime | None = None,
                     end: AwareDatetime | None = None, db: Session = DbDep, _=ANALYST):
    s, e = _range(start, end)
    if kind == "orders":
        rows = [{"provider": o.provider, "external_order_id": o.external_order_id, "status": o.status,
                 "commission": str(o.commission), "currency": o.currency, "occurred_at": o.occurred_at.isoformat(),
                 "subid": o.subid, "post_id": o.post_id, "website_id": o.website_id, "merchant": o.merchant, "source": o.source}
                for o in db.scalars(select(AffiliateOrder).where(AffiliateOrder.occurred_at >= s, AffiliateOrder.occurred_at < e)
                                    .order_by(AffiliateOrder.occurred_at).limit(50000)).all()]
    else:
        rows = an.breakdown(db, s, e, kind)
    return Response(an.to_csv(rows), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{kind}-{s.date()}-{e.date()}.csv"'})


class OrderOut(BaseModel):
    id: int
    provider: str
    external_order_id: str
    subid: str | None
    post_id: int | None
    website_id: int | None
    merchant: str | None
    status: str
    commission: str
    currency: str
    occurred_at: str
    source: str


@router.get("/affiliate/orders")
def list_orders(pg: Page = Depends(pagination), status: str | None = None, provider: str | None = None,
                db: Session = DbDep, _=FIN):
    stmt = select(AffiliateOrder)
    if status:
        stmt = stmt.where(AffiliateOrder.status == status)
    if provider:
        stmt = stmt.where(AffiliateOrder.provider == provider)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    items = db.scalars(stmt.order_by(AffiliateOrder.occurred_at.desc()).offset(pg.offset).limit(pg.page_size)).all()
    return {"items": [OrderOut(id=o.id, provider=o.provider, external_order_id=o.external_order_id, subid=o.subid,
                               post_id=o.post_id, website_id=o.website_id, merchant=o.merchant, status=o.status,
                               commission=str(o.commission), currency=o.currency, occurred_at=o.occurred_at.isoformat(),
                               source=o.source).model_dump() for o in items],
            "page": pg.page, "page_size": pg.page_size, "total": total}


@router.get("/affiliate/orders/{oid}/events")
def order_events(oid: int, db: Session = DbDep, _=FIN):
    rows = db.scalars(select(AffiliateOrderEvent).where(AffiliateOrderEvent.order_id == oid).order_by(AffiliateOrderEvent.id)).all()
    return [{"from_status": r.from_status, "to_status": r.to_status, "commission": str(r.commission), "source": r.source,
             "recorded_at": r.recorded_at.isoformat(), "note": (r.payload_json or {}).get("note")} for r in rows]


@router.post("/affiliate/import")
async def affiliate_import(file: UploadFile = File(...), mode: Literal["preview", "commit"] = Query("preview"),
                           db: Session = DbDep, actor: User = Depends(require_roles("analyst")),
                           idempotency_key: str | None = Header(None, alias="Idempotency-Key")):
    content = await file.read(5_000_001)
    if len(content) > 5_000_000:
        raise invalid("File tối đa 5MB")
    if mode == "preview":
        res = asvc.import_csv(db, content, actor.id, commit=False)
        db.rollback()
        return res
    key = idempotency.check_key(idempotency_key)
    h = idempotency.payload_hash({"sha": idempotency.payload_hash(content.decode("utf-8", "replace"))})
    prior = idempotency.lookup(db, actor.id, "POST /affiliate/import", key, h)
    if prior:
        return JSONResponse(prior.response_json, status_code=prior.status_code)
    res = asvc.import_csv(db, content, actor.id, commit=True)
    idempotency.store(db, actor.id, "POST /affiliate/import", key, h, 200, res)
    db.commit()
    return res


class SyncIn(BaseModel):
    since: AwareDatetime
    until: AwareDatetime


@router.post("/affiliate/sync/accesstrade", status_code=202)
def affiliate_sync(body: SyncIn, db: Session = DbDep, actor: User = Depends(require_roles("analyst"))):
    if body.until <= body.since or body.until - body.since > timedelta(days=31):
        raise invalid("Khoảng thời gian 1 giây - 31 ngày")
    job = enqueue_job(db, "affiliate_sync", {"since": body.since.isoformat(), "until": body.until.isoformat()}, actor.id)
    db.commit()
    from app.workers.dispatch import kick_dispatch

    kick_dispatch()
    return {"job_id": job.id, "status": job.status}


@webhook_router.post("/webhooks/affiliate/{provider}")
async def affiliate_webhook(provider: str, request: Request, db: Session = DbDep,
                            x_timestamp: str | None = Header(None), x_signature: str | None = Header(None)):
    if not provider.isalnum() or len(provider) > 32:
        raise invalid("provider không hợp lệ")
    body = await request.body()
    if len(body) > 100_000:
        raise invalid("Payload quá lớn")
    asvc.verify_signature(body, x_timestamp, x_signature)
    import json

    try:
        data = json.loads(body)
    except ValueError as e:
        raise invalid("JSON không hợp lệ") from e
    o, key = asvc.parse_webhook(provider.lower(), data)
    order, outcome = asvc.upsert_order(db, o, "webhook", event_key=key)
    db.commit()
    return {"outcome": outcome, "order_status": order.status if order else None}
