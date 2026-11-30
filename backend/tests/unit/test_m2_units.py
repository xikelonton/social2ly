import io
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
from PIL import Image

from app.connectors.sources.accesstrade import AccessTradeAdapter
from app.services import content as csvc
from app.services.campaigns import choose_website, suggest_slots
from app.services.tracking import add_utm, coarse_device

EXP = datetime(2026, 12, 31, 16, 59, tzinfo=UTC)


def facts(**over):
    base = dict(brand="Highlands Coffee", title="Mua 2 ly giảm 20%", conditions="Đơn từ 2 ly", description="",
                expires_at=EXP, starts_at=None, link="https://2ly.vn/hl?utm_source=facebook", domain="2ly.vn")
    base.update(over)
    return csvc.ContentFacts(**base)


def test_template_render_passes_validator():
    f = facts()
    out = csvc.TemplateProvider().generate(f, csvc.DEFAULT_TEMPLATES["offer"], "facebook_group")
    assert csvc.validate_output(out, f, "facebook_group") == []
    assert "23:59 31/12/2026" in out.body and csvc.DISCLOSURE in out.body


@pytest.mark.parametrize("extra,expected", [
    ("Giảm 50% hôm nay", "con số"),
    ("Chỉ còn 3 suất", "khan hiếm"),
    ("Đại diện chính thức Highlands", "chính thức"),
    ("Xem thêm https://other.vn", "một link"),
])
def test_validator_rejects(extra, expected):
    f = facts()
    out = csvc.TemplateProvider().generate(f, csvc.DEFAULT_TEMPLATES["offer"], "telegram_channel")
    out.body += "\n" + extra
    assert any(expected in e for e in csvc.validate_output(out, f, "telegram_channel"))


def test_validator_allows_numbers_present_in_facts():
    f = facts(conditions="Đơn từ 2 ly, tối đa 30k")
    out = csvc.TemplateProvider().generate(f, "{title} — tối đa 30k. {expires_vn} {link} {disclosure}", "facebook_page")
    assert csvc.validate_output(out, f, "facebook_page") == []


def test_template_checker_blocks_format_injection():
    assert csvc.check_template("{title} {link} {disclosure} {expires_vn}") == []
    errs = csvc.check_template("{title.__class__} {link} {disclosure} {expires_vn}")
    assert errs
    assert any("{link}" in e for e in csvc.check_template("{title} {disclosure} {expires_vn}"))


def test_utm_preserves_existing_params():
    url = add_utm("https://2ly.vn/hl?ref=abc&utm_source=old#x", {"utm_source": "facebook", "utm_medium": "social"})
    assert url == "https://2ly.vn/hl?ref=abc&utm_source=facebook&utm_medium=social#x"


def test_coarse_device():
    assert coarse_device("Mozilla/5.0 (iPhone) Mobile") == "mobile"
    assert coarse_device("Mozilla/5.0 (Windows NT 10.0)") == "desktop"
    assert coarse_device("") == "unknown"


def test_choose_website_weighted_and_deterministic():
    vs = [SimpleNamespace(website_id=i, id=i) for i in (1, 2, 3)]
    weights = {1: 60, 2: 20, 3: 20}
    picks = [choose_website(vs, weights, f"seed-{i}").website_id for i in range(3000)]
    share = picks.count(1) / len(picks)
    assert 0.55 < share < 0.65
    assert choose_website(vs, weights, "fixed") is choose_website(vs, weights, "fixed")
    assert choose_website(vs, {1: 0, 2: 0, 3: 100}, "x").website_id == 3


def test_suggest_slots_respects_window():
    d = SimpleNamespace(window_minutes=1440, max_posts_per_window=1)
    start = datetime(2026, 12, 1, 0, 0, tzinfo=UTC)
    out = suggest_slots(d, start, start + timedelta(days=10), 3)
    assert len(out) == 3 and all((b - a) >= timedelta(hours=24) for a, b in zip(out, out[1:]))
    d2 = SimpleNamespace(window_minutes=60, max_posts_per_window=1)
    out2 = suggest_slots(d2, start, start + timedelta(days=1), 3)
    assert [t.astimezone(csvc.VN).strftime("%H:%M") for t in out2] == ["07:00", "09:00", "11:30"]


def test_banner_sizes(db, sites, brand):
    from app.services.banner import render_png

    v = SimpleNamespace(title="Mua 2 ly giảm 20% cho thành viên mới — áp dụng toàn quốc", conditions="Đơn từ 2 ly. " * 20,
                        expires_at=EXP)
    for size, dims in (("1080x1080", (1080, 1080)), ("1080x1350", (1080, 1350))):
        img = Image.open(io.BytesIO(render_png(v, brand, sites["2ly.vn"], size)))
        assert img.size == dims


# ---------- AccessTrade ----------

AT_CFG = {"secret_ref": "ACCESSTRADE_API_KEY", "merchant_map": {"highlandscoffee": "highlands"},
          "merchants": ["highlandscoffee"], "landing_url_template": "https://2ly.vn/{brand_slug}", "page_limit": 2}


def _at_item(i, **over):
    d = {"id": str(1000 + i), "name": f"Ưu đãi {i}", "content": "<b>Giảm 20k</b> cho đơn từ 2 ly", "coupons": [],
         "start_time": "2026-12-01", "end_time": "2026-12-31", "link": "https://www.highlandscoffee.com.vn/promo",
         "aff_link": f"https://go.isclix.com/deep_link/{i}", "merchant": "highlandscoffee", "domain": "highlandscoffee.com.vn"}
    d.update(over)
    return d


def test_accesstrade_normalize_dates_in_vn_and_untrusted_text():
    a = AccessTradeAdapter(AT_CFG, {"2ly.vn"})
    o = a.normalize(_at_item(1, coupons=[{"coupon_code": "HL20"}]))
    assert o.external_id == "at-1001" and o.brand_slug == "highlands" and o.landing_url == "https://2ly.vn/highlands"
    assert o.expires_at == datetime(2026, 12, 31, 16, 59, 59, tzinfo=UTC)  # 23:59:59 +07:00
    assert o.starts_at == datetime(2026, 11, 30, 17, 0, tzinfo=UTC)
    assert "<b>" not in o.conditions and o.conditions.startswith("Mã: HL20")
    assert o.affiliate_url.startswith("https://go.isclix.com/") and a.validate(o) == []
    unknown = a.normalize(_at_item(2, merchant="other"))
    assert "brand_missing" in a.validate(unknown)


def test_accesstrade_requires_merchant_map():
    from app.connectors.sources.base import AdapterConfigError

    with pytest.raises(AdapterConfigError):
        AccessTradeAdapter({"secret_ref": "X"}, set())


def test_accesstrade_fetch_auth_and_pagination(monkeypatch):
    import socket

    from app.core import netguard

    monkeypatch.setenv("ACCESSTRADE_API_KEY", "at-secret")
    monkeypatch.setattr(netguard.socket, "getaddrinfo",
                        lambda h, p, proto=0: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("103.1.1.1", p))])
    seen = []

    def handler(req):
        seen.append((req.url.params.get("page"), req.url.params.get("merchant"), req.headers["authorization"]))
        page = int(req.url.params["page"])
        items = [_at_item(1), _at_item(2)] if page == 1 else [_at_item(3)]
        return httpx.Response(200, json={"data": items})

    a = AccessTradeAdapter(AT_CFG, {"2ly.vn"}, http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    r1 = a.fetch(None)
    assert len(r1.items) == 2 and r1.next_cursor == "0:2"
    r2 = a.fetch(r1.next_cursor)
    assert len(r2.items) == 1 and r2.next_cursor is None
    assert seen[0] == ("1", "highlandscoffee", "Token at-secret")


def test_accesstrade_error_body_raises(monkeypatch):
    import socket

    from app.core import netguard
    from app.core.netguard import FetchError

    monkeypatch.setenv("ACCESSTRADE_API_KEY", "k")
    monkeypatch.setattr(netguard.socket, "getaddrinfo",
                        lambda h, p, proto=0: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("103.1.1.1", p))])
    client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"success": False, "message": "bad"})))
    with pytest.raises(FetchError):
        AccessTradeAdapter(AT_CFG, set(), http_client=client).fetch(None)
