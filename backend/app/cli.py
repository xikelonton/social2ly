"""Operational CLI.

  python -m app.cli create-admin --email admin@example.com          # password via ADMIN_PASSWORD env or prompt
  python -m app.cli load-websites --file /configs/websites.yaml     # idempotent upsert of website config
  python -m app.cli seed-demo                                       # demo data; refused in staging/production
  python -m app.cli expire-vouchers
"""
from __future__ import annotations

import argparse
import getpass
import os
import sys
from datetime import timedelta
from pathlib import Path

import yaml
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.db import SessionLocal, get_engine, utcnow
from app.core.security import hash_password, validate_password_strength
from app.models import Brand, User, UserRole, Voucher, Website
from app.services import audit
from app.services import vouchers as vsvc

DEMO_TITLE_PREFIX = "Ưu đãi mẫu - không xuất bản"


def _db():
    get_engine()
    return SessionLocal()


def create_admin(email: str, password: str | None) -> int:
    password = password or os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Mật khẩu admin: ")
    validate_password_strength(password)
    db = _db()
    try:
        email = email.lower()
        if db.scalar(select(User).where(func.lower(User.email) == email)):
            print(f"User {email} đã tồn tại, bỏ qua.")
            return 0
        u = User(email=email, full_name="Administrator", password_hash=hash_password(password), active=True)
        u.role_rows = [UserRole(role="admin")]
        db.add(u)
        db.flush()
        audit.record(db, actor_id=None, action="user.bootstrap_admin", object_type="user", object_id=u.id)
        db.commit()
        print(f"Đã tạo admin {email} (id={u.id}).")
        return 0
    finally:
        db.close()


def load_websites(path: str) -> int:
    data = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    allowed = get_settings().allowed_domains
    db = _db()
    try:
        by_domain: dict[str, Website] = {}
        for item in data.get("websites", []):
            domain = item["domain"].strip().lower()
            if domain not in allowed:
                print(f"BỎ QUA {domain}: không nằm trong ALLOWED_WEBSITE_DOMAINS", file=sys.stderr)
                continue
            if item.get("adapter_type") == "mock" and get_settings().is_production:
                raise SystemExit("Mock adapter bị cấm trong production")
            w = db.scalar(select(Website).where(Website.domain == domain))
            fields = dict(
                name=item.get("name", domain), base_url=item.get("base_url", f"https://{domain}/"),
                timezone=item.get("timezone", "Asia/Ho_Chi_Minh"), adapter_type=item.get("adapter_type", "manual"),
                config_json=item.get("config", {}) or {}, enabled=bool(item.get("enabled", True)),
                weight=int(item.get("weight", 0)), notes=item.get("notes", ""),
            )
            if w is None:
                w = Website(domain=domain, **fields)
                db.add(w)
                db.flush()
                audit.record(db, actor_id=None, action="website.create", object_type="website", object_id=w.id,
                             changes={"source": "config", **fields})
                print(f"Tạo website {domain}")
            else:
                print(f"Website {domain} đã tồn tại, giữ cấu hình hiện có (sửa qua UI/API).")
            by_domain[domain] = w
        for item in data.get("websites", []):
            canon = item.get("canonical_domain")
            w = by_domain.get(item["domain"].strip().lower())
            if canon and w is not None and w.canonical_website_id is None and canon in by_domain:
                w.canonical_website_id = by_domain[canon].id
        for b in data.get("brands", []):
            if not db.scalar(select(Brand).where(Brand.slug == b["slug"])):
                db.add(Brand(slug=b["slug"], name=b["name"], currency=b.get("currency", "VND"),
                             default_commission_amount=b.get("default_commission_amount")))
                print(f"Tạo brand {b['slug']}")
        db.commit()
        return 0
    finally:
        db.close()


def seed_demo() -> int:
    s = get_settings()
    if not s.demo_allowed:
        print("TỪ CHỐI: seed-demo chỉ chạy khi APP_ENV là development/test/demo.", file=sys.stderr)
        return 2
    db = _db()
    try:
        site = db.scalar(select(Website).where(Website.domain == "2ly.vn"))
        brand = db.scalar(select(Brand).where(Brand.slug == "demo-brand"))
        if site is None:
            print("Chưa có website 2ly.vn; chạy load-websites trước.", file=sys.stderr)
            return 1
        if brand is None:
            brand = Brand(slug="demo-brand", name="Thương hiệu demo")
            db.add(brand)
            db.flush()
        now = utcnow()
        for i in range(1, 4):
            ext = f"demo-{i:03d}"
            if db.scalar(select(Voucher.id).where(Voucher.website_id == site.id, Voucher.external_id == ext)):
                continue
            data = vsvc.VoucherInput(
                brand_id=brand.id, external_id=ext, title=f"{DEMO_TITLE_PREFIX} #{i}", conditions="Dữ liệu test",
                source_url="https://2ly.vn/", landing_url="https://2ly.vn/", starts_at=now - timedelta(hours=1),
                expires_at=now + timedelta(days=i),
            )
            vsvc.create_voucher(db, site, brand, data, None, origin="manual", is_demo=True)
        db.commit()
        print("Đã tạo dữ liệu demo (is_demo=true, không bao giờ được xuất bản).")
        return 0
    finally:
        db.close()


def expire() -> int:
    db = _db()
    try:
        n = vsvc.expire_due(db)
        db.commit()
        print(f"Expired {n}")
        return 0
    finally:
        db.close()


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="app.cli")
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("create-admin")
    a.add_argument("--email", required=True)
    a.add_argument("--password")
    w = sub.add_parser("load-websites")
    w.add_argument("--file", required=True)
    sub.add_parser("seed-demo")
    sub.add_parser("expire-vouchers")
    args = p.parse_args(argv)
    if args.cmd == "create-admin":
        return create_admin(args.email, args.password)
    if args.cmd == "load-websites":
        return load_websites(args.file)
    if args.cmd == "seed-demo":
        return seed_demo()
    return expire()


if __name__ == "__main__":
    raise SystemExit(main())
