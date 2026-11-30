"""Affiliate orders (spec M13, §11): idempotent upsert, out-of-order safety, reversal handling, attribution by subid.

Sources: AccessTrade order-list API (polling — no webhook documented), CSV import, and a generic HMAC-signed webhook.
Only APPROVED orders count as revenue; outbound clicks are never counted as orders.
"""
from __future__ import annotations

import csv
import hashlib
import hmac
import io
import re
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import AppError, invalid
from app.core.netguard import FetchError, safe_get
from app.core.secrets import resolve_secret
from app.core.timeutil import parse_aware
from app.models import AffiliateOrder, AffiliateOrderEvent, Job, Post
from app.services import audit
from app.services.jobs import handler

VN = ZoneInfo("Asia/Ho_Chi_Minh")
STATUS_RANK = {"pending": 0, "approved": 1, "rejected": 1, "reversed": 2}
CSV_COLUMNS = ["provider", "external_order_id", "status", "commission", "currency", "occurred_at", "subid",
               "order_value", "merchant", "updated_at"]


@dataclass
class OrderInput:
    provider: str
    external_order_id: str
    status: str
    commission: Decimal
    occurred_at: datetime
    currency: str = "VND"
    subid: str | None = None
    order_value: Decimal | None = None
    merchant: str | None = None
    provider_updated_at: datetime | None = None
    payload: dict | None = None


def _post_id_from_subid(subid: str | None) -> int | None:
    if not subid:
        return None
    m = re.fullmatch(r"p?(\d{1,18})", subid.strip())
    return int(m.group(1)) if m else None


def upsert_order(db: Session, o: OrderInput, source: str, event_key: str | None = None) -> tuple[AffiliateOrder, str]:
    """Returns (order, outcome) where outcome ∈ created|updated|unchanged|stale|duplicate_event."""
    if o.status not in STATUS_RANK:
        raise invalid(f"Trạng thái đơn không hợp lệ: {o.status}")
    if o.commission < 0:
        raise invalid("Hoa hồng không được âm")
    key = (event_key or f"{source}:{o.provider}:{o.external_order_id}:{o.status}:{o.commission}:"
           f"{o.provider_updated_at.isoformat() if o.provider_updated_at else '-'}")[:160]
    if db.scalar(select(AffiliateOrderEvent.id).where(AffiliateOrderEvent.event_key == key)):
        existing = db.scalar(select(AffiliateOrder).where(AffiliateOrder.provider == o.provider,
                                                          AffiliateOrder.external_order_id == o.external_order_id))
        return existing, "duplicate_event"  # replayed webhook / re-imported row
    order = db.scalar(select(AffiliateOrder).where(AffiliateOrder.provider == o.provider,
                                                   AffiliateOrder.external_order_id == o.external_order_id))
    post_id = _post_id_from_subid(o.subid)
    post = db.get(Post, post_id) if post_id else None
    if order is None:
        order = AffiliateOrder(provider=o.provider, external_order_id=o.external_order_id, subid=o.subid,
                               post_id=post.id if post else None, website_id=post.website_id if post else None,
                               merchant=o.merchant, status=o.status, commission=o.commission, order_value=o.order_value,
                               currency=o.currency, occurred_at=o.occurred_at, provider_updated_at=o.provider_updated_at,
                               source=source)
        db.add(order)
        db.flush()
        _event(db, order, key, None, source, o)
        return order, "created"
    # Out-of-order delivery: ignore older updates.
    if o.provider_updated_at and order.provider_updated_at and o.provider_updated_at < order.provider_updated_at:
        _event(db, order, key, order.status, source, o, note="stale_ignored")
        return order, "stale"
    new_status = o.status
    if order.status == "approved" and o.status == "rejected":
        new_status = "reversed"  # previously approved commission is reversed, not silently replaced
    if order.status == "reversed" and o.status in ("approved", "rejected", "pending"):
        new_status = "approved" if o.status == "approved" else "reversed"
    if new_status == order.status and o.commission == order.commission:
        _event(db, order, key, order.status, source, o, note="unchanged")
        return order, "unchanged"
    prev = order.status
    order.status, order.commission = new_status, o.commission
    order.provider_updated_at = o.provider_updated_at or order.provider_updated_at
    order.order_value = o.order_value if o.order_value is not None else order.order_value
    order.updated_at = utcnow()
    _event(db, order, key, prev, source, o)
    return order, "updated"


def _event(db: Session, order: AffiliateOrder, key: str, prev: str | None, source: str, o: OrderInput, note: str | None = None):
    payload = {"note": note} if note else {}
    if o.payload:
        payload["raw"] = {k: o.payload[k] for k in list(o.payload)[:30]}
    try:
        with db.begin_nested():
            db.add(AffiliateOrderEvent(order_id=order.id, event_key=key, from_status=prev, to_status=order.status,
                                       commission=order.commission, source=source, payload_json=payload))
    except IntegrityError:
        pass


# ---------------- CSV ----------------

def _dec(v: str | None, field: str, errors: list) -> Decimal | None:
    if v in (None, ""):
        return None
    try:
        return Decimal(str(v).replace(",", "")).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        errors.append({"field": field, "message": "Không phải số"})
        return None


def import_csv(db: Session, content: bytes, actor_id: int, commit: bool) -> dict:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise invalid("CSV phải mã hóa UTF-8") from e
    reader = csv.DictReader(io.StringIO(text))
    headers = [h.strip() for h in reader.fieldnames or []]
    missing = [c for c in ("provider", "external_order_id", "status", "commission", "occurred_at") if c not in headers]
    if missing:
        raise invalid("Header CSV thiếu cột", code="csv_header", details={"missing": missing, "expected": CSV_COLUMNS})
    rows, parsed = [], []
    for i, r in enumerate(reader, start=2):
        if i > 5001:
            raise invalid("Tối đa 5000 dòng", code="csv_too_many_rows")
        r = {(k or "").strip(): (v or "").strip() for k, v in r.items() if k}
        errs: list = []
        status = r.get("status", "").lower()
        if status not in STATUS_RANK:
            errs.append({"field": "status", "message": "pending|approved|rejected|reversed"})
        commission = _dec(r.get("commission"), "commission", errs)
        if commission is None and not any(e["field"] == "commission" for e in errs):
            errs.append({"field": "commission", "message": "Bắt buộc"})
        occurred = updated = None
        for f in ("occurred_at", "updated_at"):
            if r.get(f):
                try:
                    val = parse_aware(r[f])
                    occurred, updated = (val, updated) if f == "occurred_at" else (occurred, val)
                except ValueError as e:
                    errs.append({"field": f, "message": str(e)})
        if not r.get("occurred_at"):
            errs.append({"field": "occurred_at", "message": "Bắt buộc"})
        if not r.get("external_order_id") or not r.get("provider"):
            errs.append({"field": "external_order_id", "message": "Bắt buộc provider + external_order_id"})
        rows.append({"line": i, "external_order_id": r.get("external_order_id"), "errors": errs})
        if not errs:
            parsed.append(OrderInput(provider=r["provider"].lower(), external_order_id=r["external_order_id"], status=status,
                                     commission=commission, occurred_at=occurred, currency=(r.get("currency") or "VND").upper(),
                                     subid=r.get("subid") or None, order_value=_dec(r.get("order_value"), "order_value", []),
                                     merchant=r.get("merchant") or None, provider_updated_at=updated))
    summary = {"total": len(rows), "invalid": sum(1 for r in rows if r["errors"])}
    if not commit:
        return {"mode": "preview", "summary": summary, "rows": rows}
    if summary["invalid"]:
        raise invalid("CSV còn lỗi", code="csv_has_errors", details={"rows": [r for r in rows if r["errors"]]})
    outcomes: dict[str, int] = {}
    for o in parsed:
        _, outcome = upsert_order(db, o, "csv")
        outcomes[outcome] = outcomes.get(outcome, 0) + 1
    audit.record(db, actor_id=actor_id, action="affiliate.import_csv", object_type="affiliate", changes=outcomes)
    return {"mode": "commit", "summary": summary, "outcomes": outcomes}


# ---------------- signed webhook ----------------

def verify_signature(body: bytes, timestamp: str | None, signature: str | None, now: datetime | None = None) -> None:
    s = get_settings()
    secret = s.affiliate_webhook_secret
    if len(secret) < 16:
        raise AppError(503, "webhook_disabled", "Webhook chưa được cấu hình (AFFILIATE_WEBHOOK_SECRET)")
    if not timestamp or not signature or not timestamp.isdigit():
        raise AppError(401, "invalid_signature", "Thiếu chữ ký/timestamp")
    now = now or utcnow()
    if abs(now.timestamp() - int(timestamp)) > s.affiliate_webhook_tolerance_seconds:
        raise AppError(401, "stale_webhook", "Timestamp ngoài khoảng cho phép (chống replay)")
    expected = hmac.new(secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
    sig = signature.removeprefix("sha256=")
    if not hmac.compare_digest(expected, sig):
        raise AppError(401, "invalid_signature", "Chữ ký không hợp lệ")


def parse_webhook(provider: str, data: dict[str, Any]) -> tuple[OrderInput, str]:
    try:
        event_id = str(data["event_id"])
        o = OrderInput(
            provider=provider, external_order_id=str(data["order_id"]), status=str(data["status"]).lower(),
            commission=Decimal(str(data.get("commission", "0"))).quantize(Decimal("0.01")),
            occurred_at=parse_aware(str(data["occurred_at"])), currency=str(data.get("currency", "VND")).upper()[:3],
            subid=(str(data["subid"]) if data.get("subid") else None),
            order_value=Decimal(str(data["order_value"])).quantize(Decimal("0.01")) if data.get("order_value") is not None else None,
            provider_updated_at=parse_aware(str(data["updated_at"])) if data.get("updated_at") else None,
            payload={k: data[k] for k in ("event_id", "order_id", "status") if k in data},
        )
    except (KeyError, ValueError, InvalidOperation) as e:
        raise invalid("Payload webhook không hợp lệ", code="invalid_payload") from e
    return o, f"webhook:{provider}:{event_id}"[:160]


# ---------------- AccessTrade order-list (polling) ----------------

AT_HOSTS = {"api.accesstrade.vn"}


def _at_time(v: Any) -> datetime | None:
    if not v:
        return None
    s = str(v).strip()
    try:
        if s.endswith("Z") or "+" in s[10:]:
            return parse_aware(s)
        return datetime.fromisoformat(s).replace(tzinfo=VN)  # docs give no tz; assume VN (D22)
    except ValueError:
        return None


def at_status(item: dict) -> str:
    approved, pending, rejected = (int(item.get(k) or 0) for k in ("order_approved", "order_pending", "order_reject"))
    if approved > 0 and int(item.get("is_confirmed") or 0) == 1:
        return "approved"
    if rejected > 0 and approved == 0 and pending == 0:
        return "rejected"
    return "pending"


def fetch_accesstrade_orders(since: datetime, until: datetime, http_client=None, sleep=None) -> list[OrderInput]:
    key = resolve_secret(get_settings().accesstrade_orders_secret_ref)
    if not key:
        raise AppError(409, "missing_secret", "Chưa cấu hình access key AccessTrade")
    out: list[OrderInput] = []
    base = get_settings().accesstrade_api_base.rstrip("/")
    page = 1
    while page <= 100:
        q = urlencode({"since": since.strftime("%Y-%m-%dT%H:%M:%SZ"), "until": until.strftime("%Y-%m-%dT%H:%M:%SZ"),
                       "page": page, "limit": 300})
        kwargs = {"sleep": sleep} if sleep else {}
        resp = safe_get(f"{base}/order-list?{q}", AT_HOSTS, headers={"Authorization": f"Token {key}",
                                                                    "Accept": "application/json"},
                        client=http_client, **kwargs)
        data = resp.json()
        if isinstance(data, dict) and data.get("success") is False:
            raise FetchError(f"AccessTrade: {str(data.get('message'))[:200]}")
        items = (data or {}).get("data") or []
        for it in items:
            if not isinstance(it, dict) or not it.get("order_id"):
                continue
            occurred = _at_time(it.get("sales_time")) or until
            out.append(OrderInput(
                provider="accesstrade", external_order_id=str(it["order_id"]), status=at_status(it),
                commission=Decimal(str(it.get("pub_commission") or 0)).quantize(Decimal("0.01")),
                occurred_at=occurred, currency="VND", subid=(str(it["utm_content"]) if it.get("utm_content") else None),
                order_value=Decimal(str(it["billing"])).quantize(Decimal("0.01")) if it.get("billing") is not None else None,
                merchant=it.get("merchant"), provider_updated_at=_at_time(it.get("update_time")),
                payload={k: it.get(k) for k in ("order_id", "merchant", "is_confirmed", "order_approved", "order_pending",
                                                "order_reject")}))
        if len(items) < 300:
            break
        page += 1
    return out


def sync_accesstrade(db: Session, since: datetime, until: datetime, actor_id: int | None = None, http_client=None) -> dict:
    if until <= since or until - since > timedelta(days=31):
        raise invalid("Khoảng thời gian 1 giây - 31 ngày")
    db.commit()  # no transaction during the external call
    orders = fetch_accesstrade_orders(since, until, http_client=http_client)
    outcomes: dict[str, int] = {}
    for o in orders:
        _, outcome = upsert_order(db, o, "api")
        outcomes[outcome] = outcomes.get(outcome, 0) + 1
    audit.record(db, actor_id=actor_id, action="affiliate.sync_accesstrade", object_type="affiliate",
                 changes={"since": since, "until": until, **outcomes})
    db.commit()
    return {"fetched": len(orders), **outcomes}


@handler("affiliate_sync")
def _job_affiliate_sync(db: Session, job: Job) -> dict:
    p = job.payload_json
    return sync_accesstrade(db, parse_aware(p["since"]), parse_aware(p["until"]), actor_id=job.created_by)
