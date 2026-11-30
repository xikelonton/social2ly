"""Analytics (spec M13/M15, §11 KPI). Real data only: clicks from tracking redirects (bot-filtered), orders from the
affiliate source of truth (approved only for revenue). Missing data is reported as None ("N/A"), never estimated."""
from __future__ import annotations

import csv
import io
from collections import defaultdict
from datetime import datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import AffiliateOrder, Campaign, ClickEvent, Destination, Post, TrackingLink, Website

ZERO = Decimal("0")


def _ratio(a, b):
    return None if not b else round(float(a) / float(b), 6)


def _clicks(db: Session, start: datetime, end: datetime, group_col=None, **filters):
    q = (select(*([group_col] if group_col is not None else []), func.count(ClickEvent.id))
         .join(TrackingLink, TrackingLink.id == ClickEvent.tracking_link_id)
         .where(ClickEvent.occurred_at >= start, ClickEvent.occurred_at < end, ClickEvent.bot_flag.is_(False)))
    if group_col is TrackingLink.post_id and not any(filters.values()):
        return {k: n for k, n in db.execute(q.group_by(group_col)).all()}  # fast path: no Post join needed
    q = q.join(Post, Post.id == TrackingLink.post_id)
    if filters.get("channel"):
        q = q.join(Destination, Destination.id == Post.destination_id)
    q = _apply(q, **filters)
    if group_col is not None:
        return {k: n for k, n in db.execute(q.group_by(group_col)).all()}
    return db.scalar(q) or 0


def _apply(q, website_id=None, channel=None, campaign_id=None):
    if website_id:
        q = q.where(Post.website_id == website_id)
    if channel:
        q = q.where(Destination.channel == channel)
    if campaign_id:
        q = q.where(Post.campaign_id == campaign_id)
    return q


def _orders(db: Session, start: datetime, end: datetime, group_col=None, **filters):
    allow_demo = get_settings().app_env in ("demo", "test")
    q = (select(*([group_col] if group_col is not None else []), AffiliateOrder.status, func.count(AffiliateOrder.id),
                func.coalesce(func.sum(AffiliateOrder.commission), 0))
         .where(AffiliateOrder.occurred_at >= start, AffiliateOrder.occurred_at < end))
    needs_post = bool(filters.get("channel") or filters.get("campaign_id")) or group_col is Post.destination_id
    if needs_post:
        q = q.outerjoin(Post, Post.id == AffiliateOrder.post_id)
    if filters.get("channel"):
        q = q.outerjoin(Destination, Destination.id == Post.destination_id)
    if not allow_demo:
        q = q.where(AffiliateOrder.is_demo.is_(False))
    if filters.get("website_id"):
        q = q.where(AffiliateOrder.website_id == filters["website_id"])
    if filters.get("channel"):
        q = q.where(Destination.channel == filters["channel"])
    if filters.get("campaign_id"):
        q = q.where(Post.campaign_id == filters["campaign_id"])
    cols = ([group_col] if group_col is not None else []) + [AffiliateOrder.status]
    rows = db.execute(q.group_by(*cols)).all()
    out: dict = defaultdict(lambda: defaultdict(lambda: {"count": 0, "commission": ZERO}))
    for r in rows:
        key = r[0] if group_col is not None else None
        status, n, amount = r[-3], r[-2], r[-1]
        out[key][status] = {"count": n, "commission": Decimal(str(amount))}
    return out


def _kpis(clicks: int | None, by_status: dict, cost: Decimal | None = None) -> dict:
    appr = by_status.get("approved", {"count": 0, "commission": ZERO})
    pend = by_status.get("pending", {"count": 0, "commission": ZERO})
    rej = by_status.get("rejected", {"count": 0, "commission": ZERO})
    rev = by_status.get("reversed", {"count": 0, "commission": ZERO})
    return {
        "clicks": clicks,
        "orders_approved": appr["count"], "orders_pending": pend["count"],
        "orders_rejected": rej["count"], "orders_reversed": rev["count"],
        "commission_approved": str(appr["commission"]), "commission_pending": str(pend["commission"]),
        "conversion_rate": _ratio(appr["count"], clicks),
        "epc": _ratio(appr["commission"], clicks),
        "ctr": None,  # no impression source → N/A (spec §11)
        "roi": (round(float((appr["commission"] - cost) / cost), 6) if cost and cost > 0 else None),
    }


def summary(db: Session, start: datetime, end: datetime, website_id=None, channel=None, campaign_id=None) -> dict:
    f = {"website_id": website_id, "channel": channel, "campaign_id": campaign_id}
    clicks = _clicks(db, start, end, **f)
    orders = _orders(db, start, end, **f)[None]
    cost = None
    if campaign_id:
        c = db.get(Campaign, campaign_id)
        cost = c.cost_budget if c else None
    bot = db.scalar(select(func.count(ClickEvent.id)).where(ClickEvent.occurred_at >= start, ClickEvent.occurred_at < end,
                                                             ClickEvent.bot_flag.is_(True))) or 0
    unattributed = db.scalar(select(func.count(AffiliateOrder.id)).where(
        AffiliateOrder.occurred_at >= start, AffiliateOrder.occurred_at < end, AffiliateOrder.post_id.is_(None))) or 0
    posts_published = db.scalar(_apply(select(func.count(Post.id)).join(Destination, Destination.id == Post.destination_id)
                                       .where(Post.published_at >= start, Post.published_at < end), **f)) or 0
    return {"range": {"start": start, "end": end}, **_kpis(clicks, orders, cost), "bot_clicks_filtered": bot,
            "orders_unattributed": unattributed, "posts_published": posts_published,
            "notes": [f"Số liệu được cache tối đa {get_settings().analytics_cache_seconds}s.",
                      "Click chỉ đếm qua link redirect /r/; bài dùng link trực tiếp được đo bằng GA4 trên website.",
                      "Doanh thu = hoa hồng đơn approved; không tính click outbound là đơn."]}


def breakdown(db: Session, start: datetime, end: datetime, by: str, limit: int | None = None, **filters) -> list[dict]:
    col = {"posts": TrackingLink.post_id, "websites": Post.website_id, "destinations": Post.destination_id}[by]
    order_col = {"posts": AffiliateOrder.post_id, "websites": AffiliateOrder.website_id, "destinations": Post.destination_id}[by]
    clicks = _clicks(db, start, end, group_col=col, **filters)
    orders = _orders(db, start, end, group_col=order_col, **filters)
    keys = {k for k in set(clicks) | set(orders) if k is not None}
    if limit and len(keys) > limit:
        # Rank cheaply first (approved commission, clicks), then build KPI rows only for the top `limit`.
        def score(k):
            appr = orders.get(k, {}).get("approved", {"commission": ZERO})["commission"]
            return (appr, clicks.get(k, 0))
        keys = set(sorted(keys, key=score, reverse=True)[:limit])
    names = {}
    if by == "websites":
        names = {w.id: w.domain for w in db.scalars(select(Website).where(Website.id.in_(keys))).all()} if keys else {}
    elif by == "destinations":
        names = {d.id: d.name for d in db.scalars(select(Destination).where(Destination.id.in_(keys))).all()} if keys else {}
    rows = [{"id": k, "name": names.get(k, str(k)), **_kpis(clicks.get(k, 0), orders.get(k, {}))} for k in keys]
    rows.sort(key=lambda r: (Decimal(r["commission_approved"]), r["clicks"] or 0), reverse=True)
    return rows[:limit] if limit else rows


def recommendations(db: Session, start: datetime, end: datetime, campaign_id: int | None = None) -> dict:
    """M15: suggest website allocation by EPC — only with enough sample; the user must apply changes."""
    s = get_settings()
    rows = breakdown(db, start, end, "websites", campaign_id=campaign_id)
    eligible = [r for r in rows if (r["clicks"] or 0) >= s.analytics_min_clicks and r["orders_approved"] >= s.analytics_min_orders]
    if len(eligible) < 2:
        return {"status": "insufficient_data", "min_clicks": s.analytics_min_clicks, "min_orders": s.analytics_min_orders,
                "websites": rows, "suggested_allocation": None,
                "message": "Chưa đủ dữ liệu để kết luận; giữ phân bổ hiện tại."}
    total = sum(r["epc"] for r in eligible) or 1
    alloc = {str(r["id"]): max(5, round(100 * r["epc"] / total)) for r in eligible}
    return {"status": "ok", "websites": rows, "suggested_allocation": alloc,
            "message": "Đề xuất theo EPC; cần người duyệt áp dụng vào chiến dịch."}


_DANGEROUS = ("=", "+", "-", "@", "\t", "\r")


def csv_safe(v) -> str:
    s = "" if v is None else str(v)
    return "'" + s if s.startswith(_DANGEROUS) else s


def to_csv(rows: list[dict]) -> bytes:
    if not rows:
        return "﻿".encode()
    buf = io.StringIO()
    w = csv.writer(buf)
    cols = list(rows[0].keys())
    w.writerow(cols)
    for r in rows:
        w.writerow([csv_safe(r.get(c)) for c in cols])
    return ("﻿" + buf.getvalue()).encode("utf-8")


def purge_clicks(db: Session, now: datetime) -> int:
    from datetime import timedelta

    from sqlalchemy import delete

    cutoff = now - timedelta(days=get_settings().click_retention_days)
    res = db.execute(delete(ClickEvent).where(ClickEvent.occurred_at < cutoff))
    return res.rowcount or 0


