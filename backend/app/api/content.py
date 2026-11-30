"""M2 routers: destinations, templates, campaigns, posts workflow, media, calendar, group assistant, redirect."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from pydantic import AwareDatetime
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import READ_ROLES, DbDep, Page, check_version, pagination, require_roles
from app.api.schemas import PageOut
from app.api.schemas_m2 import (
    ApprovalOut,
    AttemptOut,
    BannerIn,
    CalendarItem,
    CampaignCreate,
    CampaignOut,
    CampaignPatch,
    CredentialIn,
    DestinationCreate,
    DestinationOut,
    DestinationPatch,
    DestinationVerifyIn,
    GenerateIn,
    ManualConfirmIn,
    MediaOut,
    NotificationOut,
    PostOut,
    PostPatch,
    ReasonIn,
    ReconcileIn,
    ScheduleIn,
    TemplateCreate,
    TemplateOut,
    TemplatePatch,
    VersionIn,
)
from app.core.db import utcnow
from app.core.errors import AppError, conflict, invalid, not_found
from app.core.netguard import is_url_allowed
from app.models import (
    Approval,
    Brand,
    Campaign,
    Destination,
    Media,
    Notification,
    Post,
    PublishAttempt,
    Template,
    TrackingLink,
    User,
    Website,
)
from app.services import audit, banner, idempotency, tracking
from app.services import campaigns as csvc
from app.services import destinations as dsvc
from app.services import posts as psvc
from app.services.content import check_template
from app.services.settings import is_globally_paused

router = APIRouter()
public_router = APIRouter(tags=["tracking"])
READ = Depends(require_roles(*READ_ROLES))
EDIT = Depends(require_roles("editor"))
REVIEW = Depends(require_roles("reviewer"))
OPERATE = Depends(require_roles("operator"))
DEST_MANAGE = Depends(require_roles("operator", "editor"))
CANCEL = Depends(require_roles("editor", "reviewer"))


def _page(db, stmt, pg: Page, order):
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    return total, db.scalars(stmt.order_by(order).offset(pg.offset).limit(pg.page_size)).all()


def _touch(obj) -> None:
    obj.updated_at = utcnow()


# =============== destinations ===============

@router.get("/destinations", response_model=PageOut[DestinationOut], tags=["destinations"])
def list_destinations(pg: Page = Depends(pagination), channel: str | None = None, permission_status: str | None = None,
                      q: str | None = Query(None, max_length=100), db: Session = DbDep, _=READ):
    stmt = select(Destination)
    if channel:
        stmt = stmt.where(Destination.channel == channel)
    if permission_status:
        stmt = stmt.where(Destination.permission_status == permission_status)
    if q:
        stmt = stmt.where(or_(Destination.name.contains(q), Destination.url.contains(q)))
    total, items = _page(db, stmt, pg, Destination.id)
    return PageOut(items=items, page=pg.page, page_size=pg.page_size, total=total)


@router.post("/destinations", response_model=DestinationOut, status_code=201, tags=["destinations"])
def create_destination(body: DestinationCreate, db: Session = DbDep, actor: User = DEST_MANAGE):
    ext = dsvc.parse_url(body.channel, body.url)
    if db.scalar(select(Destination.id).where(Destination.channel == body.channel, Destination.external_id == ext)):
        raise conflict("Kênh/nhóm đã tồn tại", code="duplicate_destination")
    d = Destination(**body.model_dump(), external_id=ext, permission_status="unverified", allows_affiliate=False)
    db.add(d)
    db.flush()
    audit.record(db, actor_id=actor.id, action="destination.create", object_type="destination", object_id=d.id,
                 changes=body.model_dump())
    db.commit()
    return d


@router.get("/destinations/{dest_id}", response_model=DestinationOut, tags=["destinations"])
def get_destination(dest_id: int, db: Session = DbDep, _=READ):
    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    return d


@router.patch("/destinations/{dest_id}", response_model=DestinationOut, tags=["destinations"])
def patch_destination(dest_id: int, body: DestinationPatch, db: Session = DbDep, actor: User = DEST_MANAGE):
    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    check_version(d, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    if "url" in data:
        ext = dsvc.parse_url(d.channel, data["url"])
        if ext != d.external_id and db.scalar(select(Destination.id).where(
                Destination.channel == d.channel, Destination.external_id == ext)):
            raise conflict("Kênh/nhóm đã tồn tại", code="duplicate_destination")
        d.external_id = ext
    before = {k: getattr(d, k) for k in data}
    changed = {k for k, v in data.items() if getattr(d, k) != v}
    for k, v in data.items():
        setattr(d, k, v)
    dsvc.on_rules_changed(db, d, actor.id, changed)
    if "enabled" in changed and not d.enabled:
        psvc.cancel_pending_posts(db, actor.id, "destination_disabled", destination_id=d.id)
    _touch(d)
    audit.record(db, actor_id=actor.id, action="destination.update", object_type="destination", object_id=d.id,
                 changes=audit.diff(before, data))
    db.commit()
    db.refresh(d)
    return d


@router.post("/destinations/{dest_id}/verify", response_model=DestinationOut, tags=["destinations"])
def verify_destination(dest_id: int, body: DestinationVerifyIn, db: Session = DbDep, actor: User = DEST_MANAGE):
    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    check_version(d, body.version)
    dsvc.verify(db, d, actor.id, allows_affiliate=body.allows_affiliate, evidence_ref=body.evidence_ref,
                rules_text=body.rules_text)
    _touch(d)
    db.commit()
    db.refresh(d)
    return d


@router.post("/destinations/{dest_id}/revoke", tags=["destinations"])
def revoke_destination(dest_id: int, body: ReasonIn, db: Session = DbDep, actor: User = DEST_MANAGE):
    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    check_version(d, body.version)
    n = dsvc.revoke(db, d, actor.id, body.reason)
    _touch(d)
    db.commit()
    db.refresh(d)
    return {"destination": DestinationOut.model_validate(d), "cancelled_posts": n}


# =============== templates ===============

@router.get("/templates", response_model=PageOut[TemplateOut], tags=["templates"])
def list_templates(pg: Page = Depends(pagination), db: Session = DbDep, _=READ):
    total, items = _page(db, select(Template), pg, Template.id)
    return PageOut(items=items, page=pg.page, page_size=pg.page_size, total=total)


@router.post("/templates", response_model=TemplateOut, status_code=201, tags=["templates"])
def create_template(body: TemplateCreate, db: Session = DbDep, actor: User = EDIT):
    errs = check_template(body.body)
    if errs:
        raise invalid("Template không hợp lệ", code="template_invalid", details=errs)
    t = Template(**body.model_dump(), created_by=actor.id)
    db.add(t)
    db.flush()
    audit.record(db, actor_id=actor.id, action="template.create", object_type="template", object_id=t.id)
    db.commit()
    return t


@router.patch("/templates/{tid}", response_model=TemplateOut, tags=["templates"])
def patch_template(tid: int, body: TemplatePatch, db: Session = DbDep, actor: User = EDIT):
    t = db.get(Template, tid)
    if not t:
        raise not_found()
    check_version(t, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    if "body" in data:
        errs = check_template(data["body"])
        if errs:
            raise invalid("Template không hợp lệ", code="template_invalid", details=errs)
    for k, v in data.items():
        setattr(t, k, v)
    _touch(t)
    audit.record(db, actor_id=actor.id, action="template.update", object_type="template", object_id=t.id,
                 changes={"fields": sorted(data)})
    db.commit()
    db.refresh(t)
    return t


# =============== campaigns ===============

def _check_campaign(db: Session, start, end, brand_id, allocation) -> None:
    if start >= end:
        raise invalid("end_at phải sau start_at", code="invalid_range")
    if brand_id is not None and db.get(Brand, brand_id) is None:
        raise invalid("brand_id không tồn tại")
    for k, v in (allocation or {}).items():
        if not str(k).isdigit() or db.get(Website, int(k)) is None or v < 0 or v > 100:
            raise invalid("allocation_json phải dạng {website_id: weight 0-100}", code="invalid_allocation")


@router.get("/campaigns", response_model=PageOut[CampaignOut], tags=["campaigns"])
def list_campaigns(pg: Page = Depends(pagination), status: str | None = None, db: Session = DbDep, _=READ):
    stmt = select(Campaign)
    if status:
        stmt = stmt.where(Campaign.status == status)
    total, items = _page(db, stmt, pg, Campaign.id.desc())
    return PageOut(items=items, page=pg.page, page_size=pg.page_size, total=total)


@router.post("/campaigns", response_model=CampaignOut, status_code=201, tags=["campaigns"])
def create_campaign(body: CampaignCreate, db: Session = DbDep, actor: User = EDIT,
                    idempotency_key: str | None = Header(None, alias="Idempotency-Key")):
    key = idempotency.check_key(idempotency_key)
    h = idempotency.payload_hash(body.model_dump())
    prior = idempotency.lookup(db, actor.id, "POST /campaigns", key, h)
    if prior:
        return JSONResponse(prior.response_json, status_code=prior.status_code)
    _check_campaign(db, body.start_at, body.end_at, body.brand_id, body.allocation_json)
    if db.scalar(select(Campaign.id).where(Campaign.slug == body.slug)):
        raise conflict("Slug chiến dịch đã tồn tại", code="duplicate_campaign")
    c = Campaign(**body.model_dump(), owner_id=actor.id, status="draft")
    db.add(c)
    db.flush()
    audit.record(db, actor_id=actor.id, action="campaign.create", object_type="campaign", object_id=c.id,
                 changes=body.model_dump())
    out = CampaignOut.model_validate(c)
    idempotency.store(db, actor.id, "POST /campaigns", key, h, 201, out.model_dump(mode="json"))
    db.commit()
    return out


@router.get("/campaigns/{cid}", response_model=CampaignOut, tags=["campaigns"])
def get_campaign(cid: int, db: Session = DbDep, _=READ):
    c = db.get(Campaign, cid)
    if not c:
        raise not_found()
    return c


@router.patch("/campaigns/{cid}", response_model=CampaignOut, tags=["campaigns"])
def patch_campaign(cid: int, body: CampaignPatch, db: Session = DbDep, actor: User = EDIT):
    c = db.get(Campaign, cid)
    if not c:
        raise not_found()
    check_version(c, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    _check_campaign(db, data.get("start_at", c.start_at), data.get("end_at", c.end_at), c.brand_id,
                    data.get("allocation_json"))
    if c.status in ("ended", "cancelled") and data.get("status") not in (None, c.status):
        raise conflict("Chiến dịch đã kết thúc/hủy", code="invalid_state")
    before = {k: getattr(c, k) for k in data}
    for k, v in data.items():
        setattr(c, k, v)
    if data.get("status") == "cancelled":
        for p in db.scalars(select(Post).where(Post.campaign_id == c.id, Post.status.in_(psvc.PENDING))).all():
            psvc.cancel(db, p, actor.id, "campaign_cancelled")
    _touch(c)
    audit.record(db, actor_id=actor.id, action="campaign.update", object_type="campaign", object_id=c.id,
                 changes=audit.diff(before, data))
    db.commit()
    db.refresh(c)
    return c


@router.post("/campaigns/{cid}/generate", tags=["campaigns"])
def generate_posts(cid: int, body: GenerateIn, db: Session = DbDep, actor: User = EDIT,
                   idempotency_key: str | None = Header(None, alias="Idempotency-Key")):
    c = db.get(Campaign, cid)
    if not c:
        raise not_found()
    key = idempotency.check_key(idempotency_key)
    h = idempotency.payload_hash({"cid": cid, **body.model_dump()})
    prior = idempotency.lookup(db, actor.id, "POST /campaigns/generate", key, h)
    if prior:
        return JSONResponse(prior.response_json, status_code=prior.status_code)
    result = csvc.generate(db, c, voucher_ids=body.voucher_ids, destination_ids=body.destination_ids,
                           template_id=body.template_id, banner_size=body.banner_size, actor_id=actor.id,
                           propose_schedule=body.propose_schedule, content_type=body.content_type)
    idempotency.store(db, actor.id, "POST /campaigns/generate", key, h, 200, result)
    db.commit()
    return result


# =============== posts ===============

def _post_out(db: Session, p: Post, stage: str | None = None, with_guard: bool = True,
              paused: bool | None = None) -> PostOut:
    out = PostOut.model_validate(p)
    if with_guard and p.status not in ("PUBLISHED", "MANUAL_REPORTED", "CANCELLED", "REJECTED", "EXPIRED", "FAILED"):
        st = stage or {"DRAFT": "submit", "IN_REVIEW": "approve", "APPROVED": "schedule", "SCHEDULED": "schedule",
                       "MANUAL_READY": "manual_ready"}.get(p.status, "publish")
        out.guard = [r for r in psvc.guard_post(db, p, st, paused=paused) if not (r == "duplicate_offer" and st != "schedule")
                     and not (r == "past_schedule" and p.status != "APPROVED")]
    return out


def _load_post(db: Session, pid: int, version: int | None = None) -> Post:
    p = db.get(Post, pid)
    if not p:
        raise not_found("Không tìm thấy bài")
    if version is not None:
        check_version(p, version)
    return p


def _done(db: Session, p: Post) -> PostOut:
    _touch(p)
    db.commit()
    db.refresh(p)
    return _post_out(db, p)


@router.get("/posts", response_model=PageOut[PostOut], tags=["posts"])
def list_posts(pg: Page = Depends(pagination), status: str | None = None, campaign_id: int | None = None,
               destination_id: int | None = None, website_id: int | None = None, voucher_id: int | None = None,
               q: str | None = Query(None, max_length=100), with_guard: bool = False, db: Session = DbDep, _=READ):
    """`with_guard=true` adds per-post guard reasons (costly; use small pages)."""
    stmt = select(Post)
    for col, val in ((Post.status, status), (Post.campaign_id, campaign_id), (Post.destination_id, destination_id),
                     (Post.website_id, website_id), (Post.voucher_id, voucher_id)):
        if val is not None:
            stmt = stmt.where(col == val)
    stmt = psvc.search_filter(stmt, q)
    total, items = _page(db, stmt, pg, Post.id.desc())
    paused = is_globally_paused(db)
    return PageOut(items=[_post_out(db, p, with_guard=with_guard, paused=paused) for p in items], page=pg.page,
                   page_size=pg.page_size, total=total)


@router.get("/posts/{pid}", response_model=PostOut, tags=["posts"])
def get_post(pid: int, db: Session = DbDep, _=READ):
    return _post_out(db, _load_post(db, pid))


@router.get("/posts/{pid}/approvals", response_model=list[ApprovalOut], tags=["posts"])
def post_approvals(pid: int, db: Session = DbDep, _=READ):
    _load_post(db, pid)
    return db.scalars(select(Approval).where(Approval.post_id == pid).order_by(Approval.id.desc())).all()


@router.patch("/posts/{pid}", response_model=PostOut, tags=["posts"])
def patch_post(pid: int, body: PostPatch, db: Session = DbDep, actor: User = EDIT):
    p = _load_post(db, pid, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    psvc.edit_post(db, p, actor.id, body=data.get("body"), headline=data.get("headline"),
                   media_id=data["media_id"] if "media_id" in data else False,
                   scheduled_at=data["scheduled_at"] if "scheduled_at" in data else False)
    return _done(db, p)


@router.post("/posts/{pid}/regenerate", response_model=PostOut, tags=["posts"])
def regenerate_post(pid: int, body: VersionIn, db: Session = DbDep, actor: User = EDIT):
    p = _load_post(db, pid, body.version)
    psvc.regenerate(db, p, actor.id)
    return _done(db, p)


@router.post("/posts/{pid}/banner", response_model=PostOut, tags=["posts"])
def make_banner(pid: int, body: BannerIn, db: Session = DbDep, actor: User = EDIT):
    p = _load_post(db, pid, body.version)
    c = psvc.load_ctx(db, p)
    if p.voucher_revision != c.voucher.current_revision:
        raise conflict("Voucher đã thay đổi, hãy tạo lại nội dung trước", code="voucher_changed")
    m = banner.create_banner(db, c.voucher, c.brand, c.website, body.size, actor.id)
    psvc.edit_post(db, p, actor.id, media_id=m.id)
    return _done(db, p)


@router.post("/posts/{pid}/submit", response_model=PostOut, tags=["posts"])
def submit_post(pid: int, body: VersionIn, db: Session = DbDep, actor: User = EDIT):
    p = _load_post(db, pid, body.version)
    psvc.submit(db, p, actor.id)
    return _done(db, p)


@router.post("/posts/{pid}/approve", response_model=PostOut, tags=["posts"])
def approve_post(pid: int, body: VersionIn, db: Session = DbDep, actor: User = REVIEW):
    p = _load_post(db, pid, body.version)
    psvc.approve(db, p, actor.id, body.note)
    return _done(db, p)


@router.post("/posts/{pid}/reject", response_model=PostOut, tags=["posts"])
def reject_post(pid: int, body: ReasonIn, db: Session = DbDep, actor: User = REVIEW):
    p = _load_post(db, pid, body.version)
    psvc.reject(db, p, actor.id, body.reason)
    return _done(db, p)


@router.post("/posts/{pid}/revoke-approval", response_model=PostOut, tags=["posts"])
def revoke_post_approval(pid: int, body: ReasonIn, db: Session = DbDep, actor: User = REVIEW):
    p = _load_post(db, pid, body.version)
    psvc.revoke_approval(db, p, actor.id, body.reason)
    return _done(db, p)


@router.post("/posts/{pid}/schedule", response_model=PostOut, tags=["posts"])
def schedule_post(pid: int, body: ScheduleIn, db: Session = DbDep, actor: User = EDIT):
    p = _load_post(db, pid, body.version)
    psvc.schedule(db, p, actor.id, body.scheduled_at)
    return _done(db, p)


@router.post("/posts/{pid}/cancel", response_model=PostOut, tags=["posts"])
def cancel_post(pid: int, body: ReasonIn, db: Session = DbDep, actor: User = CANCEL):
    p = _load_post(db, pid, body.version)
    psvc.cancel(db, p, actor.id, body.reason)
    return _done(db, p)


@router.post("/posts/{pid}/manual-confirm", response_model=PostOut, tags=["posts"])
def manual_confirm(pid: int, body: ManualConfirmIn, db: Session = DbDep, actor: User = OPERATE):
    p = _load_post(db, pid, body.version)
    psvc.manual_confirm(db, p, actor.id, body.outcome, body.permalink, body.note)
    return _done(db, p)


@router.post("/posts/{pid}/verify-evidence", response_model=PostOut, tags=["posts"])
def verify_post_evidence(pid: int, body: VersionIn, db: Session = DbDep, actor: User = REVIEW):
    p = _load_post(db, pid, body.version)
    psvc.verify_evidence(db, p, actor.id, body.note or "")
    return _done(db, p)


# =============== media ===============

@router.get("/media/{mid}", response_model=MediaOut, tags=["media"])
def get_media(mid: int, db: Session = DbDep, _=READ):
    m = db.get(Media, mid)
    if not m:
        raise not_found()
    return m


@router.get("/media/{mid}/file", tags=["media"])
def get_media_file(mid: int, db: Session = DbDep, _=READ):
    m = db.get(Media, mid)
    if not m:
        raise not_found()
    path = banner.media_path(m.object_key)
    if not path.is_file():
        raise not_found("File media không còn trên volume")
    return FileResponse(path, media_type=m.mime, filename=f"banner-{m.id}.png",
                        headers={"Cache-Control": "private, max-age=3600"})


# =============== calendar & assistant ===============

@router.get("/calendar", response_model=list[CalendarItem], tags=["calendar"])
def calendar(start: AwareDatetime, end: AwareDatetime, destination_id: int | None = None,
             website_id: int | None = None, db: Session = DbDep, _=READ):
    if end <= start or (end - start).days > 62:
        raise invalid("Khoảng thời gian 1-62 ngày")
    stmt = select(Post).where(Post.scheduled_at >= start, Post.scheduled_at < end,
                              Post.status.not_in(("CANCELLED", "REJECTED")))
    if destination_id:
        stmt = stmt.where(Post.destination_id == destination_id)
    if website_id:
        stmt = stmt.where(Post.website_id == website_id)
    return db.scalars(stmt.order_by(Post.scheduled_at).limit(1000)).all()


@router.get("/assistant/queue", tags=["assistant"])
def assistant_queue(db: Session = DbDep, _=Depends(require_roles("operator", "reviewer"))):
    rows = []
    for p, reasons in psvc.manual_queue(db):
        d = db.get(Destination, p.destination_id)
        rows.append({"post": _post_out(db, p, "manual_ready").model_dump(mode="json"),
                     "destination": {"id": d.id, "name": d.name, "url": d.url, "rules_text": d.rules_text,
                                     "channel": d.channel, "external_id": d.external_id},
                     "blocked_reasons": reasons, "can_post": not reasons})
    return {"items": rows}


@router.post("/assistant/process-due", tags=["assistant"])
def run_process_due(db: Session = DbDep, actor: User = Depends(require_roles("admin"))):
    stats = psvc.process_due(db)
    db.commit()
    return stats


# =============== public redirect ===============

@public_router.get("/r/{slug}")
def redirect(slug: str, request: Request, db: Session = DbDep):
    if not slug.replace("-", "").replace("_", "").isalnum() or len(slug) > 32:
        raise not_found()
    link = db.scalar(select(TrackingLink).where(TrackingLink.opaque_slug == slug))
    if link is None or not link.enabled:
        raise not_found()
    post = db.get(Post, link.post_id)
    website = db.get(Website, post.website_id) if post else None
    # Re-validate on every hit: never redirect outside the website allowlist (no open redirect).
    if website is None or not website.enabled or not is_url_allowed(link.validated_target, website.allowed_hosts):
        raise not_found()
    try:
        tracking.record_click(db, link, request.headers.get("user-agent", ""), getattr(request.state, "request_id", None))
        db.commit()
    except IntegrityError:
        db.rollback()
    return RedirectResponse(link.validated_target, status_code=302, headers={"Referrer-Policy": "no-referrer-when-downgrade",
                                                                              "Cache-Control": "no-store"})



# =============== M3: publishing ops ===============

ADMIN = Depends(require_roles("admin"))


@router.get("/posts/{pid}/attempts", response_model=list[AttemptOut], tags=["posts"])
def post_attempts(pid: int, db: Session = DbDep, _=READ):
    _load_post(db, pid)
    return db.scalars(select(PublishAttempt).where(PublishAttempt.post_id == pid).order_by(PublishAttempt.attempt_no)).all()


@router.post("/posts/{pid}/retry", response_model=PostOut, tags=["posts"])
def retry_post(pid: int, body: VersionIn, db: Session = DbDep, actor: User = CANCEL):
    from app.services.publisher import retry

    p = _load_post(db, pid, body.version)
    retry(db, p, actor.id)
    return _done(db, p)


@router.post("/posts/{pid}/reconcile", response_model=PostOut, tags=["posts"])
def reconcile_post(pid: int, body: ReconcileIn, db: Session = DbDep,
                   actor: User = Depends(require_roles("reviewer", "operator"))):
    from app.services.publisher import reconcile

    p = _load_post(db, pid, body.version)
    reconcile(db, p, actor.id, body.outcome, body.external_id, body.permalink, body.note)
    return _done(db, p)


@router.put("/destinations/{dest_id}/credential", response_model=DestinationOut, tags=["destinations"])
def set_credential(dest_id: int, body: CredentialIn, db: Session = DbDep, actor: User = ADMIN):
    from app.core.crypto import encrypt

    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    check_version(d, body.version)
    if d.channel == "facebook_group":
        raise invalid("Nhóm Facebook chỉ đăng thủ công, không lưu token", code="manual_only")
    d.encrypted_credential = encrypt(body.token.strip())
    d.credential_set_at, d.credential_expires_at = utcnow(), body.expires_at
    audit.record(db, actor_id=actor.id, action="destination.credential_set", object_type="destination", object_id=d.id,
                 changes={"expires_at": body.expires_at})  # the token itself is never audited
    _touch(d)
    db.commit()
    db.refresh(d)
    return d


@router.delete("/destinations/{dest_id}/credential", response_model=DestinationOut, tags=["destinations"])
def delete_credential(dest_id: int, db: Session = DbDep, actor: User = ADMIN):
    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    d.encrypted_credential, d.credential_set_at, d.credential_expires_at = None, None, None
    audit.record(db, actor_id=actor.id, action="destination.credential_deleted", object_type="destination", object_id=d.id)
    _touch(d)
    db.commit()
    db.refresh(d)
    return d


@router.post("/destinations/{dest_id}/check-credentials", tags=["destinations"])
def check_credentials(dest_id: int, db: Session = DbDep, actor: User = ADMIN):
    """Read-only provider call (no posting). Requires PUBLISH_MODE mock/live."""
    from app.connectors.providers import ProviderUnavailable, get_provider

    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    try:
        r = get_provider(d).validate_credentials()
    except ProviderUnavailable as e:
        raise AppError(409, "provider_unavailable", str(e)) from e
    ok = r.outcome == "published"
    audit.record(db, actor_id=actor.id, action="destination.credential_checked", object_type="destination",
                 object_id=d.id, changes={"ok": ok, "provider_code": r.provider_code})
    db.commit()
    return {"ok": ok, "provider_code": r.provider_code, "error": r.sanitized_error}


@router.post("/destinations/{dest_id}/pause", response_model=DestinationOut, tags=["destinations"])
def pause_destination(dest_id: int, body: ReasonIn, db: Session = DbDep, actor: User = DEST_MANAGE):
    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    check_version(d, body.version)
    d.paused_reason = body.reason
    audit.record(db, actor_id=actor.id, action="destination.pause", object_type="destination", object_id=d.id,
                 reason=body.reason)
    _touch(d)
    db.commit()
    db.refresh(d)
    return d


@router.post("/destinations/{dest_id}/resume", response_model=DestinationOut, tags=["destinations"])
def resume_destination(dest_id: int, body: VersionIn, db: Session = DbDep, actor: User = DEST_MANAGE):
    d = db.get(Destination, dest_id)
    if not d:
        raise not_found()
    check_version(d, body.version)
    prev = d.paused_reason
    d.paused_reason = None
    audit.record(db, actor_id=actor.id, action="destination.resume", object_type="destination", object_id=d.id,
                 changes={"paused_reason": {"from": prev, "to": None}}, reason=body.note)
    _touch(d)
    db.commit()
    db.refresh(d)
    return d


@router.get("/notifications", response_model=PageOut[NotificationOut], tags=["notifications"])
def list_notifications(pg: Page = Depends(pagination), unacked: bool = False, db: Session = DbDep, _=READ):
    stmt = select(Notification)
    if unacked:
        stmt = stmt.where(Notification.acknowledged_at.is_(None))
    total, items = _page(db, stmt, pg, Notification.id.desc())
    return PageOut(items=items, page=pg.page, page_size=pg.page_size, total=total)


@router.post("/notifications/{nid}/ack", response_model=NotificationOut, tags=["notifications"])
def ack_notification(nid: int, db: Session = DbDep, actor: User = READ):
    n = db.get(Notification, nid)
    if not n:
        raise not_found()
    if n.acknowledged_at is None:
        n.acknowledged_at, n.acknowledged_by = utcnow(), actor.id
        db.commit()
        db.refresh(n)
    return n
