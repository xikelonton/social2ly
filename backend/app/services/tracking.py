"""Tracking links & UTM (spec M12, §11). Targets are re-validated against the website allowlist on every
redirect (no open redirect). Clicks store no IP/UA fingerprint — only a bot flag and coarse device."""
from __future__ import annotations

import hashlib
import re
import secrets
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy.orm import Session

from app.core.db import utcnow
from app.core.netguard import is_url_allowed
from app.models import Campaign, ClickEvent, Destination, Post, TrackingLink, Website

_BOT = re.compile(r"(bot|crawl|spider|slurp|facebookexternalhit|preview|monitor|curl|wget|python-requests|httpx)", re.I)
UTM_KEYS = ("utm_source", "utm_medium", "utm_campaign", "utm_content")


def build_utm(destination: Destination, campaign: Campaign, post_id: int) -> dict[str, str]:
    return {"utm_source": destination.utm_source, "utm_medium": "social", "utm_campaign": campaign.slug,
            "utm_content": str(post_id)}


def add_utm(url: str, utm: dict[str, str]) -> str:
    """Append UTM, preserving existing query params (and their order) except overwriting utm_* keys."""
    p = urlsplit(url)
    q = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True) if k not in utm]
    q.extend(utm.items())
    return urlunsplit((p.scheme, p.netloc, p.path, urlencode(q), p.fragment))


def make_link(db: Session, post: Post, website: Website, destination: Destination, campaign: Campaign,
              landing_url: str, base_url: str) -> tuple[TrackingLink, str]:
    """Create/refresh the post's tracking link. Returns (link, url_to_put_in_post)."""
    if not is_url_allowed(landing_url, website.allowed_hosts):
        raise ValueError("landing_url không thuộc website")
    utm = build_utm(destination, campaign, post.id)
    target = add_utm(landing_url, utm)
    link = db.query(TrackingLink).filter_by(post_id=post.id).one_or_none()
    if link is None:
        link = TrackingLink(post_id=post.id, opaque_slug=secrets.token_urlsafe(9)[:12], validated_target=target,
                            utm_json=utm, affiliate_subid=f"p{post.id}")
        db.add(link)
    else:
        link.validated_target, link.utm_json = target, utm
    db.flush()
    public = f"{base_url.rstrip('/')}/r/{link.opaque_slug}" if destination.use_redirect else target
    return link, public


def coarse_device(ua: str) -> str:
    ua = (ua or "").lower()
    if not ua:
        return "unknown"
    if "ipad" in ua or "tablet" in ua:
        return "tablet"
    if "mobi" in ua or "android" in ua or "iphone" in ua:
        return "mobile"
    return "desktop"


def record_click(db: Session, link: TrackingLink, user_agent: str, dedup_token: str | None = None) -> ClickEvent:
    event_key = None
    if dedup_token:  # e.g. request id; prevents double-counting retries. Hashed, not stored raw.
        event_key = hashlib.sha256(f"{link.id}:{dedup_token}".encode()).hexdigest()[:64]
    ev = ClickEvent(tracking_link_id=link.id, occurred_at=utcnow(), event_key=event_key,
                    bot_flag=bool(_BOT.search(user_agent or "")) or not user_agent, coarse_device=coarse_device(user_agent))
    db.add(ev)
    return ev
