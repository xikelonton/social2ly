"""Banner renderer (spec M05): 1080x1080 / 1080x1350, brand-neutral layout, readable expiry + conditions +
domain. No brand logos unless the brand's assets_json provides an image WITH a rights_source (D21)."""
from __future__ import annotations

import hashlib
import io
import os
import textwrap
import uuid
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Brand, Media, Voucher, Website
from app.services.content import fmt_vn

SIZES = {"1080x1080": (1080, 1080), "1080x1350": (1080, 1350)}
FONT_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
    "C:/Windows/Fonts/arial.ttf",
    "C:/Windows/Fonts/segoeui.ttf",
)
BOLD_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
    "C:/Windows/Fonts/segoeuib.ttf",
)


@lru_cache(maxsize=32)
def _font(size: int, bold: bool = False):
    configured = get_settings().banner_font_path
    for path in ((configured,) if configured else ()) + (BOLD_CANDIDATES if bold else FONT_CANDIDATES) + FONT_CANDIDATES:
        if path and os.path.isfile(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size=size)


def _hex(color: str, fallback: tuple[int, int, int]) -> tuple[int, int, int]:
    try:
        c = color.lstrip("#")
        return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]
    except (ValueError, AttributeError, IndexError):
        return fallback


def _wrap(draw: ImageDraw.ImageDraw, text: str, font, max_w: int, max_lines: int) -> list[str]:
    lines: list[str] = []
    for para in (text or "").splitlines() or [""]:
        words = para.split()
        cur = ""
        for w in words:
            trial = f"{cur} {w}".strip()
            if draw.textlength(trial, font=font) <= max_w:
                cur = trial
            else:
                if cur:
                    lines.append(cur)
                cur = w if draw.textlength(w, font=font) <= max_w else textwrap.shorten(w, 30, placeholder="…")
        if cur:
            lines.append(cur)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1].rstrip(" .,") + "…"
    return lines


def render_png(voucher: Voucher, brand: Brand, website: Website, size: str) -> bytes:
    w, h = SIZES[size]
    assets = brand.assets_json or {}
    bg = _hex(assets.get("primary_color", ""), (23, 54, 46))
    accent = _hex(assets.get("accent_color", ""), (240, 196, 92))
    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)
    pad = 80
    d.rectangle([0, 0, w, 14], fill=accent)
    d.text((pad, 90), brand.name.upper(), font=_font(44, True), fill=accent)
    y = 190
    for line in _wrap(d, voucher.title, _font(76, True), w - 2 * pad, 4):
        d.text((pad, y), line, font=_font(76, True), fill=(255, 255, 255))
        y += 92
    y += 30
    cond_lines = 6 if h > 1100 else 4
    for line in _wrap(d, voucher.conditions or "", _font(38), w - 2 * pad, cond_lines):
        d.text((pad, y), line, font=_font(38), fill=(225, 235, 230))
        y += 52
    # Expiry box: always present and legible (spec M05).
    box_y = h - 300
    d.rounded_rectangle([pad, box_y, w - pad, box_y + 120], radius=24, fill=accent)
    d.text((pad + 36, box_y + 30), f"Hạn dùng: {fmt_vn(voucher.expires_at)}", font=_font(48, True), fill=bg)
    d.text((pad, h - 130), website.domain, font=_font(44, True), fill=(255, 255, 255))
    d.text((pad, h - 75), "Thông tin tham khảo — kiểm tra điều kiện tại website", font=_font(28), fill=(190, 205, 198))
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def alt_text(voucher: Voucher, brand: Brand, website: Website) -> str:
    return (f"Banner ưu đãi {brand.name}: {voucher.title}. Hạn dùng {fmt_vn(voucher.expires_at)}. "
            f"Xem tại {website.domain}.")[:1000]


def media_path(object_key: str) -> Path:
    base = Path(get_settings().media_dir).resolve()
    p = (base / object_key).resolve()
    if base not in p.parents:
        raise ValueError("invalid media key")
    return p


def create_banner(db: Session, voucher: Voucher, brand: Brand, website: Website, size: str, actor_id: int | None) -> Media:
    if size not in SIZES:
        raise ValueError("size")
    data = render_png(voucher, brand, website, size)
    if len(data) > get_settings().media_max_bytes:
        raise ValueError("banner too large")
    key = f"banners/{voucher.id}/{uuid.uuid4().hex}.png"
    path = media_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    w, h = SIZES[size]
    m = Media(object_key=key, mime="image/png", checksum=hashlib.sha256(data).hexdigest(), size_bytes=len(data),
              rights_source="generated:template-banner (no third-party assets)", width=w, height=h,
              alt_text=alt_text(voucher, brand, website), voucher_id=voucher.id, voucher_revision=voucher.current_revision,
              kind="banner", created_by=actor_id)
    db.add(m)
    db.flush()
    return m
