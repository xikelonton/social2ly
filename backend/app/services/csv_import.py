"""Voucher CSV import: preview (validate, per-row errors) and all-or-nothing commit (spec M02, §7)."""
from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError, invalid
from app.core.timeutil import parse_aware
from app.models import Brand, Voucher, Website
from app.services import vouchers as vsvc

MAX_ROWS = 2000
MAX_BYTES = 2_000_000
COLUMNS = [
    "website_domain", "brand_slug", "external_id", "title", "description", "conditions",
    "source_url", "landing_url", "starts_at", "expires_at", "commission_amount", "currency",
]
REQUIRED = ("website_domain", "brand_slug", "title")


@dataclass
class Row:
    line: int
    action: str = "create"  # create|update|unchanged
    errors: list[dict] = field(default_factory=list)
    status_after: str | None = None
    data: dict = field(default_factory=dict)
    website: Website | None = None
    brand: Brand | None = None
    existing: Voucher | None = None
    parsed: vsvc.VoucherInput | None = None

    def public(self) -> dict:
        return {"line": self.line, "action": self.action, "errors": self.errors, "status_after": self.status_after,
                "external_id": self.data.get("external_id") or None, "title": self.data.get("title")}


def _err(row: Row, field_: str, code: str, msg: str) -> None:
    row.errors.append({"field": field_, "code": code, "message": msg})


def parse_csv(content: bytes) -> list[dict]:
    if len(content) > MAX_BYTES:
        raise AppError(413, "payload_too_large", f"File CSV vượt {MAX_BYTES // 1_000_000}MB")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise invalid("File CSV phải mã hóa UTF-8") from e
    reader = csv.DictReader(io.StringIO(text))
    headers = [h.strip() for h in (reader.fieldnames or [])]
    missing = [c for c in REQUIRED if c not in headers]
    unknown = [h for h in headers if h not in COLUMNS]
    if missing or unknown:
        raise invalid("Header CSV không hợp lệ", code="csv_header",
                      details={"missing": missing, "unknown": unknown, "expected": COLUMNS})
    rows = []
    for i, r in enumerate(reader, start=2):
        if i - 1 > MAX_ROWS:
            raise invalid(f"Tối đa {MAX_ROWS} dòng mỗi lần import", code="csv_too_many_rows")
        rows.append({(k or "").strip(): (v or "").strip() for k, v in r.items() if k})
        rows[-1]["__line"] = i
    return rows


def analyze(db: Session, content: bytes) -> list[Row]:
    raw_rows = parse_csv(content)
    websites = {w.domain: w for w in db.scalars(select(Website)).all()}
    brands = {b.slug: b for b in db.scalars(select(Brand)).all()}
    seen: set[tuple[int, str]] = set()
    out: list[Row] = []
    for raw in raw_rows:
        row = Row(line=raw.pop("__line"), data=raw)
        for c in REQUIRED:
            if not raw.get(c):
                _err(row, c, "required", f"Thiếu {c}")
        w = websites.get(raw.get("website_domain", "").lower())
        if raw.get("website_domain") and w is None:
            _err(row, "website_domain", "unknown", "Website chưa được cấu hình")
        elif w is not None and w.is_alias:
            _err(row, "website_domain", "website_is_alias", "Website alias; dùng website canonical")
        b = brands.get(raw.get("brand_slug", "").lower())
        if raw.get("brand_slug") and b is None:
            _err(row, "brand_slug", "unknown", "Brand chưa tồn tại")
        dts = {}
        for f in ("starts_at", "expires_at"):
            if raw.get(f):
                try:
                    dts[f] = parse_aware(raw[f])
                except ValueError as e:
                    _err(row, f, "invalid_datetime", str(e))
        amount = None
        if raw.get("commission_amount"):
            try:
                amount = Decimal(raw["commission_amount"]).quantize(Decimal("0.01"))
            except (InvalidOperation, ValueError):
                _err(row, "commission_amount", "invalid", "Hoa hồng phải là số")
        ext = raw.get("external_id") or None
        if w is not None and ext:
            key = (w.id, ext)
            if key in seen:
                _err(row, "external_id", "duplicate_in_file", "external_id trùng trong file")
            seen.add(key)
        if w is None or b is None or row.errors:
            out.append(row)
            continue
        data = vsvc.VoucherInput(
            brand_id=b.id, title=raw.get("title", ""), external_id=ext, description=raw.get("description", ""),
            conditions=raw.get("conditions", ""), source_url=raw.get("source_url") or None,
            landing_url=raw.get("landing_url") or None, starts_at=dts.get("starts_at"),
            expires_at=dts.get("expires_at"), commission_amount=amount,
            currency=(raw.get("currency") or "VND").upper(),
        )
        for issue in vsvc.validate_fields(w, data):
            _err(row, issue.field, issue.code, issue.message)
        row.website, row.brand, row.parsed = w, b, data
        if ext:
            row.existing = db.scalar(select(Voucher).where(Voucher.website_id == w.id, Voucher.external_id == ext))
        if row.existing is not None:
            if row.existing.status == "revoked":
                _err(row, "external_id", "voucher_revoked", "Voucher đã bị thu hồi, không cập nhật")
            changes = _changes(row.existing, data)
            row.action = "update" if changes else "unchanged"
            row.status_after = (
                row.existing.status if not changes
                else ("pending_review" if vsvc.missing_review_fields(data) else "unverified")
            )
        else:
            row.status_after = "pending_review" if vsvc.missing_review_fields(data) else "unverified"
        out.append(row)
    return out


def _changes(v: Voucher, data: vsvc.VoucherInput) -> dict:
    fields = dict(
        brand_id=data.brand_id, title=data.title, description=data.description, conditions=data.conditions,
        source_url=data.source_url, landing_url=data.landing_url, starts_at=data.starts_at,
        expires_at=data.expires_at, currency=data.currency,
    )
    if data.commission_amount is not None:
        fields["commission_amount"] = data.commission_amount
    return {k: val for k, val in fields.items() if getattr(v, k) != val}


def summary(rows: list[Row]) -> dict:
    return {
        "total": len(rows),
        "valid": sum(1 for r in rows if not r.errors),
        "invalid": sum(1 for r in rows if r.errors),
        "create": sum(1 for r in rows if not r.errors and r.action == "create"),
        "update": sum(1 for r in rows if not r.errors and r.action == "update"),
        "unchanged": sum(1 for r in rows if not r.errors and r.action == "unchanged"),
    }


def commit(db: Session, rows: list[Row], actor_id: int) -> dict:
    if any(r.errors for r in rows):
        raise invalid("CSV còn lỗi, không import", code="csv_has_errors",
                      details={"summary": summary(rows), "rows": [r.public() for r in rows if r.errors]})
    created, updated = [], []
    for r in rows:
        if r.action == "create":
            v = vsvc.create_voucher(db, r.website, r.brand, r.parsed, actor_id, origin="csv")
            created.append(v.id)
        elif r.action == "update":
            vsvc.apply_changes(db, r.existing, r.website, _changes(r.existing, r.parsed), actor_id, reason="csv_import")
            updated.append(r.existing.id)
    return {"summary": summary(rows), "created_ids": created, "updated_ids": updated}
