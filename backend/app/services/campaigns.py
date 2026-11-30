"""Campaigns (spec M06) and draft generation with cross-domain dedup + weighted website allocation (D16/D17)."""
from __future__ import annotations

import hashlib
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import utcnow
from app.core.errors import AppError, invalid
from app.models import Brand, Campaign, Destination, Post, Template, Voucher, Website
from app.services import audit, banner
from app.services import posts as psvc

VN = ZoneInfo("Asia/Ho_Chi_Minh")
DEFAULT_SLOTS = ("07:00", "09:00", "11:30", "14:00", "16:30", "19:00", "21:00")  # spec §10 — test slots, not quota


def choose_website(candidates: list[Voucher], weights: dict[int, int], seed: str) -> Voucher:
    """Deterministic weighted choice among vouchers of the same offer on different websites."""
    cands = sorted(candidates, key=lambda v: v.website_id)
    w = [max(int(weights.get(v.website_id, 0)), 0) for v in cands]
    total = sum(w)
    if total <= 0:
        return cands[0]
    point = int(hashlib.sha256(seed.encode()).hexdigest(), 16) % total
    acc = 0
    for v, wi in zip(cands, w, strict=True):
        acc += wi
        if point < acc:
            return v
    return cands[-1]


def campaign_weights(db: Session, campaign: Campaign) -> dict[int, int]:
    alloc = {int(k): int(v) for k, v in (campaign.allocation_json or {}).items()}
    if alloc:
        return alloc
    return {w.id: w.weight for w in db.scalars(select(Website)).all()}


def suggest_slots(destination: Destination, start: datetime, end: datetime, count: int,
                  slots: tuple[str, ...] = DEFAULT_SLOTS, taken: list[datetime] | None = None) -> list[datetime]:
    """Spread `count` posts over VN-time slots, respecting the destination window limit."""
    taken = list(taken or [])
    win = timedelta(minutes=max(destination.window_minutes, 1))
    out: list[datetime] = []
    day: date = start.astimezone(VN).date()
    while len(out) < count and day <= end.astimezone(VN).date():
        for s in slots:
            hh, mm = (int(x) for x in s.split(":"))
            t = datetime.combine(day, time(hh, mm), tzinfo=VN).astimezone(start.tzinfo)
            if t < start or t > end:
                continue
            near = [x for x in taken if abs(x - t) < win]
            if len(near) >= max(destination.max_posts_per_window, 1):
                continue
            out.append(t)
            taken.append(t)
            if len(out) >= count:
                break
        day += timedelta(days=1)
    return out


def generate(db: Session, campaign: Campaign, *, voucher_ids: list[int], destination_ids: list[int],
             template_id: int | None, banner_size: str | None, actor_id: int, propose_schedule: bool = True,
             content_type: str = "offer", now: datetime | None = None) -> dict:
    now = now or utcnow()
    if campaign.status in ("cancelled", "ended"):
        raise AppError(409, "campaign_inactive", "Chiến dịch đã kết thúc/hủy")
    if not voucher_ids or not destination_ids:
        raise invalid("Chọn ít nhất 1 voucher và 1 kênh")
    template = db.get(Template, template_id) if template_id else None
    if template_id and template is None:
        raise invalid("Template không tồn tại")
    vouchers = db.scalars(select(Voucher).where(Voucher.id.in_(voucher_ids))).all()
    if len(vouchers) != len(set(voucher_ids)):
        raise invalid("Có voucher không tồn tại")
    if campaign.brand_id and any(v.brand_id != campaign.brand_id for v in vouchers):
        raise invalid("Voucher không thuộc brand của chiến dịch", code="brand_mismatch")
    dests = db.scalars(select(Destination).where(Destination.id.in_(destination_ids))).all()
    if len(dests) != len(set(destination_ids)):
        raise invalid("Có kênh không tồn tại")
    sites = {w.id: w for w in db.scalars(select(Website)).all()}
    brands = {b.id: b for b in db.scalars(select(Brand)).all()}
    weights = campaign_weights(db, campaign)
    by_offer: dict[str, list[Voucher]] = defaultdict(list)
    for v in vouchers:
        by_offer[v.offer_key].append(v)

    created: list[int] = []
    skipped: list[dict] = []
    for d in sorted(dests, key=lambda x: x.id):
        start = max(now, campaign.start_at)
        taken = [p.scheduled_at for p in db.scalars(select(Post).where(
            Post.destination_id == d.id, Post.status.in_(psvc.RATE_COUNTED + ("DRAFT", "IN_REVIEW", "APPROVED")),
            Post.scheduled_at.is_not(None))).all()]
        offers = sorted(by_offer)
        times = suggest_slots(d, start, campaign.end_at, len(offers), taken=taken) if propose_schedule else []
        ti = 0
        for offer_key in offers:
            cands = []
            for v in by_offer[offer_key]:
                w = sites[v.website_id]
                reasons = psvc.guard(db, voucher=v, website=w, destination=d, campaign=campaign,
                                     brand=brands[v.brand_id], when=None, stage="create")
                if reasons:
                    skipped.append({"voucher_id": v.id, "destination_id": d.id, "reasons": reasons})
                else:
                    cands.append(v)
            if not cands:
                continue
            chosen = choose_website(cands, weights, f"{campaign.id}:{d.id}:{offer_key}")
            when = times[ti] if ti < len(times) else None
            if when is not None and chosen.expires_at and when >= chosen.expires_at:
                when = None
            ti += 1
            try:
                with db.begin_nested():
                    post = psvc.create_post(db, campaign=campaign, voucher=chosen, destination=d,
                                            website=sites[chosen.website_id], template=template, actor_id=actor_id,
                                            scheduled_at=when, content_type=content_type)
                    if banner_size:
                        m = banner.create_banner(db, chosen, brands[chosen.brand_id], sites[chosen.website_id],
                                                 banner_size, actor_id)
                        post.media_id = m.id
                        psvc._rehash(db, post, d)
                created.append(post.id)
                for other in cands:
                    if other.id != chosen.id:
                        skipped.append({"voucher_id": other.id, "destination_id": d.id,
                                        "reasons": ["same_offer_other_website"]})
            except AppError as e:
                skipped.append({"voucher_id": chosen.id, "destination_id": d.id,
                                "reasons": [x.get("code") for x in (e.details or [])] or [e.code]})
    audit.record(db, actor_id=actor_id, action="campaign.generate", object_type="campaign", object_id=campaign.id,
                 changes={"created": len(created), "skipped": len(skipped)})
    return {"created_post_ids": created, "skipped": skipped}
