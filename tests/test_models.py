"""Tests de src.models : horodatages UTC explicites et anciennes valeurs."""
from datetime import datetime, timedelta, timezone

from src.models import now_iso, parse_timestamp


def test_now_iso_has_an_explicit_utc_offset():
    value = now_iso()
    assert value.endswith("+00:00")
    assert abs(datetime.now(timezone.utc) - datetime.fromisoformat(value)) < timedelta(seconds=5)


def test_parse_timestamp_reads_naive_values_as_utc():
    assert parse_timestamp("2026-12-29T20:14:56") == parse_timestamp("2026-12-29T20:14:56+00:00")
    assert parse_timestamp("2026-12-29T21:14:56+01:00") == parse_timestamp("2026-12-29T20:14:56")
