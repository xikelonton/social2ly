from datetime import UTC
from decimal import Decimal

import pytest

from app.connectors.sources.base import MappingNormalizer
from app.core.timeutil import parse_aware, valid_timezone
from app.services.audit import REDACTED, sanitize
from app.services.vouchers import compute_offer_key


def test_parse_aware_converts_to_utc():
    d = parse_aware("2026-12-01T23:59:00+07:00")
    assert d.tzinfo == UTC and d.hour == 16 and d.day == 1


@pytest.mark.parametrize("bad", ["2026-12-01T23:59:00", "2026-12-01", "tomorrow", ""])
def test_parse_aware_rejects_naive_or_garbage(bad):
    with pytest.raises(ValueError):
        parse_aware(bad)


def test_timezone_validation():
    assert valid_timezone("Asia/Ho_Chi_Minh")
    assert not valid_timezone("Mars/Base")


def test_normalize_with_field_map():
    n = MappingNormalizer({"external_id": "code", "brand_slug": "brand.slug", "expires_at": "valid.to"})
    raw = {"code": "A1", "title": " Giảm 20% ", "brand": {"slug": "Highlands"}, "valid": {"to": "2026-12-31T23:59:00+07:00"},
           "source_url": "https://2ly.vn/a", "commission_amount": "1500"}
    o = n.normalize(raw)
    assert o.external_id == "A1" and o.title == "Giảm 20%" and o.brand_slug == "highlands"
    assert o.expires_at.tzinfo == UTC and o.commission_amount == Decimal("1500.00")
    assert n.validate(o) == []


def test_normalize_flags_missing_and_invalid():
    n = MappingNormalizer()
    o = n.normalize({"id": "x", "title": "t", "brand": "b", "expires_at": "2026-12-31", "commission_amount": "abc"})
    issues = n.validate(o)
    assert "expires_at_invalid" in issues and "expires_at_missing" in issues
    assert "commission_amount_invalid" in issues and "source_url_missing" in issues


def test_offer_key_is_domain_independent_and_accent_insensitive():
    d = parse_aware("2026-12-31T10:00:00+07:00")
    assert compute_offer_key("highlands", "Mua 1 tặng 1", d) == compute_offer_key("highlands", "mua 1 TANG 1 ", d)
    assert compute_offer_key("highlands", "Mua 1 tặng 1", d) != compute_offer_key("katinat", "Mua 1 tặng 1", d)


def test_audit_sanitize_redacts_secrets_but_keeps_refs():
    out = sanitize({"password": "x", "config": {"api_key": "k", "secret_ref": "SOURCE_API_2LY"}, "token": "t"})
    assert out["password"] == REDACTED and out["token"] == REDACTED
    assert out["config"]["api_key"] == REDACTED and out["config"]["secret_ref"] == "SOURCE_API_2LY"
