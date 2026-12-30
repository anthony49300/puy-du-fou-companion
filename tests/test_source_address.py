"""L'adresse de la source ne doit sortir ni dans la base, ni dans les exports, ni dans les messages."""
import argparse
import sqlite3

from src import config, database, exporter, main
from src.collector import Collector, SourceAdapter, without_source_address


def test_addresses_are_derived_from_the_page():
    assert config.SOURCE_URL == "https://www.example.test/fr/program-day/download-today"
    assert config.HTTP_EXTRA_HEADERS["Referer"] == "https://www.example.test/fr"


def test_messages_do_not_carry_the_address():
    text = "403 for url 'https://www.example.test/fr/x?a=1' via cdn.example.test, voir https://autre.test/a"
    assert without_source_address(text) == "403 for url '[source]' via [source] voir https://autre.test/a"


def test_failed_collection_stores_no_address(tmp_path):
    class Failing(SourceAdapter):
        source_url = config.SCHEDULE_PAGE_URL

        def fetch(self, target_date):
            raise RuntimeError(f"refus pour {self.source_url}")

    path = tmp_path / "test.db"
    outcome = Collector(adapter=Failing(), db_path=path).collect(main.date_cls(2026, 8, 20))
    assert "[source]" in outcome.message
    assert b"example.test" not in path.read_bytes()


def test_collect_stops_without_address(monkeypatch, capsys):
    monkeypatch.setattr(config, "SCHEDULE_PAGE_URL", "")
    assert main.cmd_collect(argparse.Namespace(date=None, tomorrow=False, dry_run=False)) == 2
    assert "COLLECTOR_SOURCE_URL" in capsys.readouterr().out


def test_old_addresses_are_cleared_from_the_file(tmp_path):
    path = tmp_path / "old.db"
    with database.connect(path):
        pass
    conn = sqlite3.connect(path)
    conn.execute("INSERT INTO seasons (year, name) VALUES (2026, 'Saison 2026')")
    conn.execute(
        "INSERT INTO dates (date, season_id, source_url, retrieved_at, status, warnings, created_at) "
        "VALUES ('2026-08-20', 1, 'https://old.example.test/page', 'x', 'closed_day', '[\"Fermé sur la page officielle.\"]', 'x')"
    )
    conn.execute("INSERT INTO collection_logs (started_at, status, source_url) VALUES ('x', 'success', 'https://old.example.test/page')")
    conn.commit()
    conn.close()
    with database.connect(path) as conn:
        row = database.get_active_date(conn, "2026-08-20")
        assert (row["source_url"], row["warnings"]) == ("", '["Fermé sur la source."]')
        assert "url" not in exporter._build_date_payload(conn, row)["source"]
    assert b"old.example.test" not in path.read_bytes()
