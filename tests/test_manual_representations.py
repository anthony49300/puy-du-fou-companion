"""Tests du module src.manual_representations (data/manual_representations.json
éditable à la main, même principe que data/planned_closures.json)."""
import json

import pytest

from src import config, manual_representations


@pytest.fixture(autouse=True)
def _clear_cache():
    manual_representations.clear_cache()
    yield
    manual_representations.clear_cache()


def _write_config(tmp_path, monkeypatch, data):
    path = tmp_path / "manual-representations.json"
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(config, "MANUAL_REPRESENTATIONS_PATH", path)
    manual_representations.clear_cache()
    return path


def test_for_date_missing_file_returns_empty_list(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "MANUAL_REPRESENTATIONS_PATH", tmp_path / "does-not-exist.json")
    assert manual_representations.for_date("2026-12-18") == []


def test_for_date_returns_entries_for_that_date_only(tmp_path, monkeypatch):
    _write_config(tmp_path, monkeypatch, {
        "2026-12-18": [{"name": "Le Mystère de Noël", "start": "18:30", "end": "19:00"}],
        "2026-12-19": [{"name": "Le Noël du Carillon", "start": "17:00", "end": "17:20"}],
    })
    assert manual_representations.for_date("2026-12-18") == [
        {"name": "Le Mystère de Noël", "start": "18:30", "end": "19:00"}
    ]
    assert manual_representations.for_date("2026-12-20") == []


def test_all_dates_returns_everything(tmp_path, monkeypatch):
    data = {"2026-12-18": [{"name": "Le Mystère de Noël", "start": "18:30", "end": "19:00"}]}
    _write_config(tmp_path, monkeypatch, data)
    assert manual_representations.all_dates() == data
