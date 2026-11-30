"""Content engine (spec §9): facts-only rendering + validator. Template provider is the free default;
AI providers (OpenAI/Ollama) plug into the same interface later and are ALWAYS followed by the validator
and human review. Provider text and voucher source data are treated as untrusted."""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Protocol
from zoneinfo import ZoneInfo

from app.models import Brand, Destination, Voucher

DISCLOSURE = "Liên kết có thể mang lại hoa hồng cho chúng tôi."
VN = ZoneInfo("Asia/Ho_Chi_Minh")
CHANNEL_MAX_CHARS = {"facebook_group": 5000, "facebook_page": 5000, "telegram_channel": 4000}

# Claims we never allow unless explicitly permitted (spec §9: no fake official claims / scarcity).
OFFICIAL_CLAIMS = re.compile(r"\b(chính thức|official|đối tác độc quyền|đại diện)\b", re.I)
FAKE_SCARCITY = re.compile(r"(sắp hết|chỉ còn \d+|duy nhất hôm nay|cuối cùng|nhanh tay kẻo lỡ|số lượng có hạn|last chance)", re.I)
_NUM = re.compile(r"\d[\d.,]*\s*(?:%|k|K|đ|₫|vnd|VND|nghìn|ngàn|triệu)?")

DEFAULT_TEMPLATES = {
    "offer": (
        "☕ {brand} — {title}\n\n"
        "{conditions}\n\n"
        "⏰ Hạn dùng: {expires_vn}\n"
        "👉 Xem chi tiết: {link}\n\n"
        "{disclosure}"
    ),
    "guide": (
        "📌 Cách dùng ưu đãi {brand}: {title}\n\n"
        "Điều kiện: {conditions}\n"
        "Hạn dùng: {expires_vn}\n"
        "Hướng dẫn chi tiết: {link}\n\n"
        "{disclosure}"
    ),
}
PLACEHOLDERS = {"brand", "title", "conditions", "description", "expires_vn", "starts_vn", "link", "disclosure", "domain"}


@dataclass
class ContentFacts:
    brand: str
    title: str
    conditions: str
    description: str
    expires_at: datetime
    starts_at: datetime | None
    link: str
    domain: str
    official_allowed: bool = False

    @classmethod
    def from_voucher(cls, v: Voucher, brand: Brand, link: str, domain: str) -> ContentFacts:
        return cls(brand=brand.name, title=v.title, conditions=v.conditions, description=v.description,
                   expires_at=v.expires_at, starts_at=v.starts_at, link=link, domain=domain,
                   official_allowed=bool((brand.assets_json or {}).get("official_claims_allowed")))


@dataclass
class ContentOutput:
    headline: str
    body: str
    cta: str
    disclosure: str
    hashtags: list[str] = field(default_factory=list)
    media_spec: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        return asdict(self)


class ContentProvider(Protocol):
    name: str

    def generate(self, facts: ContentFacts, template_body: str, channel: str) -> ContentOutput: ...


def fmt_vn(dt: datetime | None) -> str:
    return dt.astimezone(VN).strftime("%H:%M %d/%m/%Y") if dt else ""


def check_template(body: str) -> list[str]:
    names = set(re.findall(r"{(\w+)}", body))
    errors = [f"Placeholder không hỗ trợ: {{{n}}}" for n in sorted(names - PLACEHOLDERS)]
    for required in ("link", "disclosure", "expires_vn"):
        if required not in names:
            errors.append(f"Template phải có {{{required}}}")
    if re.search(r"{[^}]*[^\w}][^}]*}", body):
        errors.append("Placeholder chỉ gồm chữ/số/_ (không cho thuộc tính/biểu thức)")
    return errors


def _render(body: str, values: dict[str, str]) -> str:
    # Plain token substitution (no str.format → no attribute/format-spec injection from templates).
    return re.sub(r"{(\w+)}", lambda m: values.get(m.group(1), m.group(0)), body)


class TemplateProvider:
    name = "template"

    def generate(self, facts: ContentFacts, template_body: str, channel: str) -> ContentOutput:
        values = {
            "brand": facts.brand, "title": facts.title, "conditions": facts.conditions or "Xem điều kiện tại link",
            "description": facts.description, "expires_vn": fmt_vn(facts.expires_at), "starts_vn": fmt_vn(facts.starts_at),
            "link": facts.link, "disclosure": DISCLOSURE, "domain": facts.domain,
        }
        body = _render(template_body, values).strip()
        tag = re.sub(r"[^0-9A-Za-z]", "", facts.brand.title().replace(" ", ""))
        return ContentOutput(
            headline=f"{facts.brand} — {facts.title}"[:255], body=body, cta="Xem chi tiết", disclosure=DISCLOSURE,
            hashtags=[f"#{tag}", "#voucher"] if tag else ["#voucher"],
            media_spec={"sizes": ["1080x1080", "1080x1350"], "expires_vn": values["expires_vn"], "domain": facts.domain},
        )


def _numbers(text: str) -> set[str]:
    return {re.sub(r"\s+", "", m.group(0)).rstrip(".,").lower() for m in _NUM.finditer(text or "")}


def validate_output(out: ContentOutput, facts: ContentFacts, channel: str) -> list[str]:
    """Hard rules applied to every provider output (template or AI)."""
    errors: list[str] = []
    if DISCLOSURE not in out.body:
        errors.append("Thiếu câu disclosure affiliate")
    if facts.link not in out.body:
        errors.append("Link đích trong bài bị thay đổi hoặc thiếu")
    if fmt_vn(facts.expires_at) not in out.body:
        errors.append("Thiếu hoặc sai hạn dùng")
    allowed_numbers = _numbers(" ".join([facts.title, facts.conditions, facts.description, fmt_vn(facts.expires_at),
                                         fmt_vn(facts.starts_at), facts.link, facts.domain, facts.brand]))
    invented = sorted(n for n in _numbers(out.body.replace(facts.link, "")) - allowed_numbers if any(c.isdigit() for c in n))
    if invented:
        errors.append(f"Có con số không có trong dữ kiện nguồn: {', '.join(invented[:5])}")
    facts_text = f"{facts.title} {facts.conditions} {facts.description}"
    if not facts.official_allowed and OFFICIAL_CLAIMS.search(out.body) and not OFFICIAL_CLAIMS.search(facts_text):
        errors.append("Không được dùng claim chính thức/đại diện thương hiệu")
    if FAKE_SCARCITY.search(out.body) and not FAKE_SCARCITY.search(facts_text):
        errors.append("Không được tạo khan hiếm giả")
    urls = re.findall(r"https?://\S+", out.body)
    if any(u.rstrip(").,") != facts.link for u in urls):
        errors.append("Bài chỉ được chứa đúng một link đích đã xác thực")
    limit = CHANNEL_MAX_CHARS.get(channel, 4000)
    if len(out.body) > limit:
        errors.append(f"Bài vượt {limit} ký tự cho kênh {channel}")
    return errors


def get_provider(name: str = "template") -> ContentProvider:
    # Only the free template provider is wired; AI providers are optional (D20) and must keep this interface.
    return TemplateProvider()


def content_hash(body: str, link_url: str, media_checksum: str | None, voucher_id: int, voucher_revision: int,
                 destination: Destination | None = None) -> str:
    payload = {"body": body, "link": link_url, "media": media_checksum, "voucher": voucher_id, "rev": voucher_revision,
               "dest": destination.id if destination else None}
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
