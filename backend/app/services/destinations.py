"""Destinations (spec M03): manual registration, human verification of group rules, revoke blocks jobs."""
from __future__ import annotations

import re
from urllib.parse import urlsplit

from sqlalchemy.orm import Session

from app.core.db import utcnow
from app.core.errors import conflict, invalid
from app.models import Destination
from app.services import audit
from app.services.posts import cancel_pending_posts

FB_HOSTS = {"www.facebook.com", "facebook.com", "m.facebook.com"}
RULE_FIELDS = ("rules_text", "allows_affiliate", "max_posts_per_window", "window_minutes", "dedup_window_days",
               "allowed_brand_slugs", "url")


def parse_url(channel: str, url: str) -> str:
    """Validate the destination URL and return its external id."""
    p = urlsplit(url.strip())
    host = (p.hostname or "").lower()
    if p.scheme != "https" or p.username or p.password:
        raise invalid("URL phải là HTTPS, không chứa thông tin đăng nhập", code="invalid_url")
    parts = [x for x in p.path.split("/") if x]
    if channel == "facebook_group":
        if host not in FB_HOSTS or len(parts) < 2 or parts[0] != "groups":
            raise invalid("URL nhóm phải dạng https://www.facebook.com/groups/<id>", code="invalid_url")
        return parts[1]
    if channel == "facebook_page":
        if host not in FB_HOSTS or not parts or parts[0] in ("groups", "share", "login"):
            raise invalid("URL Page phải dạng https://www.facebook.com/<page>", code="invalid_url")
        if parts[0] == "profile.php":
            m = re.search(r"id=(\d+)", p.query)
            if not m:
                raise invalid("URL Page không hợp lệ", code="invalid_url")
            return m.group(1)
        return parts[0]
    if channel == "telegram_channel":
        if host != "t.me" or not parts or not re.fullmatch(r"[A-Za-z0-9_]{5,64}", parts[0]):
            raise invalid("URL Telegram phải dạng https://t.me/<channel>", code="invalid_url")
        return parts[0]
    raise invalid("channel không hợp lệ")


def verify(db: Session, d: Destination, actor_id: int, *, allows_affiliate: bool, evidence_ref: str,
           rules_text: str | None = None) -> Destination:
    if d.permission_status == "revoked" and not evidence_ref:
        raise invalid("Cần bằng chứng mới để cấp lại quyền")
    if not evidence_ref or len(evidence_ref.strip()) < 3:
        raise invalid("Bắt buộc có bằng chứng (ảnh nội quy / xác nhận của admin)", code="evidence_required")
    if rules_text is not None:
        d.rules_text = rules_text
    if not d.rules_text.strip():
        raise invalid("Cần nhập nội quy nhóm/kênh trước khi xác minh", code="rules_required")
    prev = d.permission_status
    d.allows_affiliate = allows_affiliate
    d.permission_status = "allowed" if allows_affiliate else "denied"
    d.evidence_ref = evidence_ref.strip()[:1000]
    d.checked_at, d.checked_by, d.revoked_reason = utcnow(), actor_id, None
    audit.record(db, actor_id=actor_id, action="destination.verify", object_type="destination", object_id=d.id,
                 changes={"permission_status": {"from": prev, "to": d.permission_status},
                          "allows_affiliate": allows_affiliate, "evidence_ref": d.evidence_ref})
    if d.permission_status != "allowed":
        cancel_pending_posts(db, actor_id, "destination_denied", destination_id=d.id)
    return d


def revoke(db: Session, d: Destination, actor_id: int, reason: str) -> int:
    if not reason or len(reason.strip()) < 3:
        raise invalid("Bắt buộc nhập lý do thu hồi", code="reason_required")
    if d.permission_status == "revoked":
        raise conflict("Quyền đã bị thu hồi", code="invalid_state")
    prev = d.permission_status
    d.permission_status, d.revoked_reason = "revoked", reason.strip()[:500]
    n = cancel_pending_posts(db, actor_id, f"destination_revoked: {reason.strip()[:200]}", destination_id=d.id)
    audit.record(db, actor_id=actor_id, action="destination.revoke", object_type="destination", object_id=d.id,
                 changes={"permission_status": {"from": prev, "to": "revoked"}, "cancelled_posts": n}, reason=reason)
    return n


def on_rules_changed(db: Session, d: Destination, actor_id: int, changed: set[str]) -> None:
    """Changing rules/limits of a verified destination requires re-verification."""
    if d.permission_status == "allowed" and changed & {"rules_text", "allows_affiliate", "url"}:
        d.permission_status = "unverified"
        audit.record(db, actor_id=actor_id, action="destination.needs_reverify", object_type="destination",
                     object_id=d.id, changes={"fields": sorted(changed)})
