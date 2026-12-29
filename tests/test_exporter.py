"""Tests de src.exporter spécifiques à la gestion des saisons : dossiers
d'historique par année, statut "hors saison" de today.json, et bilan de
fin de saison. Le smoke-test général de validité des JSON exportés vit
dans tests/test_statistics.py (aux côtés des tests de statistiques dont
l'export dépend).
"""
import json

import pytest

from src import calendar_config, config, database, exporter, normalizer, season_config
from src.models import now_iso


@pytest.fixture(autouse=True)
def _isolate_seasons_config(tmp_path, monkeypatch):
    # Isole ces tests du vrai data/seasons.json (dont le contenu réel
    # changera une fois des dates de saison renseignées) : sans ça, la
    # synchronisation automatique dans export_today()/collect() pourrait
    # écraser les dates posées directement en base par ces tests.
    monkeypatch.setattr(config, "SEASONS_CONFIG_PATH", tmp_path / "seasons-unused.json")
    season_config.clear_cache()
    yield
    season_config.clear_cache()


@pytest.fixture()
def conn(tmp_path):
    connection = database.get_connection(tmp_path / "test.db")
    database.init_db(connection)
    yield connection
    connection.close()


def _add_day(conn, date_str, *, status="ok"):
    season_id = database.get_or_create_season(conn, int(date_str[:4]))
    date_id, _ = database.create_date_version(
        conn,
        date_str=date_str,
        season_id=season_id,
        source_url="https://example.test",
        source_file=None,
        source_hash=f"hash-{date_str}",
        retrieved_at=now_iso(),
        program_published_at=None,
        status=status,
    )
    spectacle_id = database.get_or_create_spectacle(
        conn, name="Les Vikings", slug="les-vikings", category="spectacle"
    )
    database.insert_representation(
        conn, date_id=date_id, spectacle_id=spectacle_id, start_time="11:30", end_time=None,
        is_continuous=False, status=config.REPR_STATUS_SCHEDULED, source_text="11:30 Les Vikings",
    )
    return date_id


def test_write_json_skips_rewrite_when_only_timestamp_differs(tmp_path):
    """Évite un faux changement Git (et donc un commit automatique inutile)
    à chaque export quand rien de réel n'a changé."""
    path = tmp_path / "out.json"
    exporter._write_json(path, {"updated_at": "2026-01-01T00:00:00", "value": 42})
    exporter._write_json(path, {"updated_at": "2026-01-01T00:00:01", "value": 42})

    content = json.loads(path.read_text(encoding="utf-8"))
    assert content["updated_at"] == "2026-01-01T00:00:00"  # fichier non réécrit


def test_write_json_rewrites_when_real_content_changes(tmp_path):
    path = tmp_path / "out.json"
    exporter._write_json(path, {"updated_at": "t1", "value": 42})
    exporter._write_json(path, {"updated_at": "t2", "value": 43})

    content = json.loads(path.read_text(encoding="utf-8"))
    assert content == {"updated_at": "t2", "value": 43}


def test_export_history_writes_into_year_subfolder(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2026-08-26")

    count = exporter.export_history(conn)

    assert count == 1
    assert (tmp_path / "history" / "2026" / "2026-08-26.json").exists()
    assert not (tmp_path / "history" / "2026-08-26.json").exists()


def test_export_history_exposes_next_opening_for_a_closed_day(conn, tmp_path, monkeypatch):
    # Régression : "demain"/"après-demain" sur la page Programme se lisent
    # via history/{date}.json (pas today.json) — ce fichier doit donc, lui
    # aussi, exposer next_opening pour un jour fermé, pas seulement today.json.
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    season_id = database.get_or_create_season(conn, 2026)
    database.create_date_version(
        conn, date_str="2026-09-30", season_id=season_id, source_url="https://example.test",
        source_file=None, source_hash="hash", retrieved_at=now_iso(), program_published_at=None,
        status=config.DATE_STATUS_CLOSED_DAY, next_opening_date="2026-10-03",
    )

    exporter.export_history(conn)

    payload = json.loads((tmp_path / "history" / "2026" / "2026-09-30.json").read_text(encoding="utf-8"))
    assert payload["next_opening"] == "2026-10-03"


def test_export_today_reports_before_season(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")
    database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")

    payload = exporter.export_today(conn, reference_date="2026-02-01")

    assert payload["status"] == config.DATE_STATUS_OUT_OF_SEASON
    assert payload["season_window"] == {"start": "2026-04-11", "end": "2026-11-08"}
    assert payload["next_opening"] == "2026-04-11"
    assert payload["spectacles"] == []


def test_export_today_passes_through_closed_day_status(conn, tmp_path, monkeypatch):
    """Une fermeture ponctuelle EN saison (voir DATE_STATUS_CLOSED_DAY,
    constatée par Collector.collect via schedule_json_parser) doit
    ressortir telle quelle dans today.json — pas réinterprétée comme
    "hors saison" (qui repose sur une plage de dates configurée, absente
    ici) ni comme une erreur."""
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")
    season_id = database.get_or_create_season(conn, 2026)
    database.create_date_version(
        conn, date_str="2026-08-28", season_id=season_id, source_url="https://example.test",
        source_file=None, source_hash="hash-closed", retrieved_at=now_iso(),
        program_published_at=None, status=config.DATE_STATUS_CLOSED_DAY,
        warnings=["Le Puy du Fou est fermé le 2026-08-28."],
    )

    payload = exporter.export_today(conn, reference_date="2026-08-28")

    assert payload["status"] == config.DATE_STATUS_CLOSED_DAY
    assert payload["spectacles"] == []
    assert payload["representation_count"] == 0
    assert payload["warnings"] == ["Le Puy du Fou est fermé le 2026-08-28."]


def test_export_today_exposes_next_opening_for_a_directly_known_closed_day(conn, tmp_path, monkeypatch):
    # Régression : une date CONNUE directement (pas de repli "stale") avec
    # une réouverture annoncée à la collecte doit exposer next_opening —
    # avant le fix, ce champ restait à None sauf en repli "hors saison"
    # (l'accueil affichait alors "0 spectacle" plutôt que la date de
    # réouverture, malgré l'info déjà connue de la collecte).
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")
    season_id = database.get_or_create_season(conn, 2026)
    database.create_date_version(
        conn, date_str="2026-09-29", season_id=season_id, source_url="https://example.test",
        source_file=None, source_hash="hash-closed", retrieved_at=now_iso(),
        program_published_at=None, status=config.DATE_STATUS_CLOSED_DAY,
        warnings=["Le Puy du Fou est fermé le 2026-09-29."],
        next_opening_date="2026-10-03",
    )

    payload = exporter.export_today(conn, reference_date="2026-09-29")

    assert payload["status"] == config.DATE_STATUS_CLOSED_DAY
    assert payload["next_opening"] == "2026-10-03"


def test_export_today_reports_after_season_with_next_opening(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")
    database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")
    database.set_season_dates(conn, 2027, start_date="2027-04-10", end_date=None)
    _add_day(conn, "2026-08-26")

    payload = exporter.export_today(conn, reference_date="2026-12-01")

    assert payload["status"] == config.DATE_STATUS_OUT_OF_SEASON
    assert payload["next_opening"] == "2027-04-10"
    # Describes the requested day; the last programme is only referenced.
    assert payload["date"] == "2026-12-01"
    assert payload["spectacles"] == [] and payload["nocturne"] is None
    assert payload["representation_count"] == payload["spectacle_count"] == 0
    assert payload["last_programme_date"] == "2026-08-26"
    assert payload["season"]["year"] == 2026


def test_export_today_after_season_without_known_next_opening(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")
    database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")

    payload = exporter.export_today(conn, reference_date="2026-12-01")

    assert payload["status"] == config.DATE_STATUS_OUT_OF_SEASON
    assert payload["next_opening"] is None


def test_out_of_season_info_handles_season_spanning_new_year(conn):
    """Cas réel : une saison peut chevaucher le nouvel an (ex: 'Noël au Puy
    du Fou' jusqu'en janvier). Une date de janvier doit être reconnue comme
    dans la saison de l'année précédente (recherche par PLAGE de dates,
    pas par année calendaire de reference_date)."""
    database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")

    # Dans la saison (qui se termine en janvier 2027).
    in_season, _, _ = exporter._out_of_season_info(conn, "2027-01-02")
    assert in_season is False

    # Réellement hors saison, après la fin réelle (2027-01-03).
    out, window, next_opening = exporter._out_of_season_info(conn, "2027-01-10")
    assert out is True
    assert window == {"start": "2026-04-04", "end": "2027-01-03"}
    assert next_opening is None


@pytest.fixture()
def _winter_seasons(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")
    database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")
    database.set_season_dates(conn, 2027, start_date="2027-03-27", end_date="2028-01-02")


def test_export_today_around_the_season_limits(conn, _winter_seasons):
    _add_day(conn, "2027-01-03")
    season_config.sync_all_to_database(conn)

    last_day = exporter.export_today(conn, reference_date="2027-01-03")
    assert last_day["status"] == "ok" and last_day["season"]["year"] == 2026
    assert last_day["spectacles"]

    day_after = exporter.export_today(conn, reference_date="2027-01-04")
    assert (day_after["date"], day_after["status"]) == ("2027-01-04", config.DATE_STATUS_OUT_OF_SEASON)
    assert day_after["season"]["year"] == 2026
    assert day_after["spectacles"] == []
    assert day_after["next_opening"] == "2027-03-27"
    assert day_after["last_programme_date"] == "2027-01-03"

    _add_day(conn, "2027-03-27")
    # A programme already collected for the opening day is not "the last one".
    eve = exporter.export_today(conn, reference_date="2027-03-26")
    assert (eve["status"], eve["last_programme_date"]) == (config.DATE_STATUS_OUT_OF_SEASON, "2027-01-03")

    opening = exporter.export_today(conn, reference_date="2027-03-27")
    assert opening["status"] == "ok" and opening["season"]["year"] == 2027


def test_export_today_before_the_first_season_has_no_season(conn, _winter_seasons):
    payload = exporter.export_today(conn, reference_date="2026-01-15")
    assert payload["date"] == "2026-01-15" and payload["season"] is None
    assert payload["next_opening"] == "2026-04-04" and payload["last_programme_date"] is None


def test_export_today_keeps_the_stale_fallback_during_the_season(conn, _winter_seasons):
    _add_day(conn, "2026-12-31")
    payload = exporter.export_today(conn, reference_date="2027-01-02")
    assert payload["status"] == config.DATE_STATUS_STALE
    assert payload["date"] == "2026-12-31" and payload["spectacles"]


def test_early_january_moves_back_to_the_season_it_ends(conn, _winter_seasons, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2027-01-02")  # stored under 2027, as the old collector did
    exporter.export_history(conn)
    assert (tmp_path / "history" / "2027" / "2027-01-02.json").exists()

    season_config.sync_all_to_database(conn)
    exporter.export_history(conn)

    assert (tmp_path / "history" / "2026" / "2027-01-02.json").exists()
    assert not (tmp_path / "history" / "2027" / "2027-01-02.json").exists()
    assert database.list_active_dates(conn, 2027) == []


def test_export_seasons_lists_bounds_and_planned_closures(conn, _winter_seasons, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "SEASONS_JSON", tmp_path / "seasons.json")
    monkeypatch.setattr(exporter.planned_closures, "all_gaps", lambda: {"2027": [("2027-11-08", "2027-11-26")]})
    seasons = exporter.export_seasons(conn)["seasons"]
    assert [s["year"] for s in seasons] == [2026, 2027]
    assert seasons[0]["planned_closures"] == []
    assert seasons[1]["planned_closures"] == [{"from": "2027-11-08", "to": "2027-11-26"}]


def test_per_year_views_exist_as_soon_as_the_opening_day_is_collected(conn, _winter_seasons, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2026-08-01")
    assert exporter.export_per_year_views(conn, today="2027-03-25") == [2026]
    _add_day(conn, "2027-03-27")
    assert exporter.export_per_year_views(conn, today="2027-03-25") == [2026, 2027]


def test_export_today_unaffected_when_season_dates_unknown(conn, tmp_path, monkeypatch):
    """Aucune régression : sans dates de saison renseignées, le comportement
    par défaut (erreur "aucune donnée") reste inchangé."""
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")

    payload = exporter.export_today(conn, reference_date="2026-12-01")

    assert payload["status"] == config.DATE_STATUS_ERROR
    assert payload["season_window"] is None


def test_export_season_recap_contents(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")
    _add_day(conn, "2026-08-25")
    _add_day(conn, "2026-08-26")

    payload = exporter.export_season_recap(conn, 2026)

    assert payload["year"] == 2026
    assert payload["start_date"] == "2026-04-11"
    assert payload["end_date"] == "2026-11-08"
    assert payload["days_collected"] == 2
    assert payload["total_representations"] == 2
    assert payload["representations_by_category"] == {"spectacle": 2}

    path = tmp_path / "history" / "2026" / "recap.json"
    assert path.exists()
    assert json.loads(path.read_text(encoding="utf-8"))["year"] == 2026


def test_export_season_recap_counts_closed_days(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")
    _add_day(conn, "2026-08-25")
    _add_day(conn, "2026-08-26")
    season_id = database.get_or_create_season(conn, 2026)
    database.create_date_version(
        conn, date_str="2026-08-27", season_id=season_id, source_url="https://example.test",
        source_file=None, source_hash="hash-closed", retrieved_at=now_iso(), program_published_at=None,
        status=config.DATE_STATUS_CLOSED_DAY,
    )

    payload = exporter.export_season_recap(conn, 2026)

    assert payload["days_collected"] == 2  # le jour fermé n'a aucune représentation
    assert payload["closed_days_count"] == 1


def test_export_season_recap_unknown_year_returns_none(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    assert exporter.export_season_recap(conn, 1999) is None


def test_maybe_export_season_recaps_finished_is_final_in_progress_is_not(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    database.set_season_dates(conn, 2025, start_date="2025-04-01", end_date="2025-11-01")  # terminée
    database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")  # en cours
    _add_day(conn, "2025-08-01")
    _add_day(conn, "2026-08-26")

    generated = exporter.maybe_export_season_recaps(conn, today="2026-08-27")

    assert sorted(generated) == [2025, 2026]
    recap_2025 = json.loads((tmp_path / "history" / "2025" / "recap.json").read_text(encoding="utf-8"))
    recap_2026 = json.loads((tmp_path / "history" / "2026" / "recap.json").read_text(encoding="utf-8"))
    assert recap_2025["final"] is True and recap_2025["as_of_date"] == "2025-11-01"
    assert recap_2026["final"] is False and recap_2026["as_of_date"] == "2026-08-27"


def test_maybe_export_season_recaps_does_not_overwrite_a_final_recap(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    database.set_season_dates(conn, 2025, start_date="2025-04-01", end_date="2025-11-01")
    _add_day(conn, "2025-08-01")

    first = exporter.maybe_export_season_recaps(conn, today="2026-01-01")
    assert first == [2025]

    path = tmp_path / "history" / "2025" / "recap.json"
    original_content = path.read_text(encoding="utf-8")

    # Une nouvelle représentation est ajoutée après coup (ex: correction) ;
    # le recap final déjà généré ne doit PAS être silencieusement mis à jour.
    _add_day(conn, "2025-08-02")
    second = exporter.maybe_export_season_recaps(conn, today="2026-01-02")

    assert second == []
    assert path.read_text(encoding="utf-8") == original_content


def test_maybe_export_season_recaps_updates_in_progress_recap_once_per_month(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")
    _add_day(conn, "2026-08-01")

    first = exporter.maybe_export_season_recaps(conn, today="2026-08-15")
    assert first == [2026]

    # Même mois : pas de régénération, même avec de nouvelles données.
    _add_day(conn, "2026-08-16")
    second = exporter.maybe_export_season_recaps(conn, today="2026-08-20")
    assert second == []

    # Nouveau mois calendaire : régénération, avec un as_of_date à jour.
    third = exporter.maybe_export_season_recaps(conn, today="2026-09-01")
    assert third == [2026]
    recap = json.loads((tmp_path / "history" / "2026" / "recap.json").read_text(encoding="utf-8"))
    assert recap["final"] is False
    assert recap["as_of_date"] == "2026-09-01"


# ---------------------------------------------------------------------------
# Vues par saison (data/json/history/{année}/{stats,spectacles}.json) —
# plusieurs saisons en base ne doivent plus être mélangées par défaut.
# ---------------------------------------------------------------------------

def test_export_stats_default_is_global_across_seasons(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "STATS_JSON", tmp_path / "stats.json")
    _add_day(conn, "2025-08-01")
    _add_day(conn, "2026-08-01")

    payload = exporter.export_stats(conn)

    assert payload["global"]["total_representations"] == 2
    assert sorted(s["year"] for s in payload["by_season"]) == [2025, 2026]


def test_export_stats_scoped_to_one_season_excludes_the_other(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2025-08-01")
    _add_day(conn, "2026-08-01")

    payload = exporter.export_stats(conn, 2025)

    assert payload["global"]["total_representations"] == 1
    assert "by_season" not in payload  # n'a de sens que pour la vue globale
    assert (tmp_path / "history" / "2025" / "stats.json").exists()


def test_export_spectacles_scoped_excludes_a_spectacle_absent_that_season(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2025-08-01")  # Les Vikings, via _add_day
    date_id_2026 = _add_day(conn, "2026-08-01")
    bal_id = database.get_or_create_spectacle(
        conn, name="Le Bal des Oiseaux Fantômes", slug="le-bal-des-oiseaux-fantomes", category="spectacle"
    )
    database.insert_representation(
        conn, date_id=date_id_2026, spectacle_id=bal_id, start_time="10:15", end_time=None,
        is_continuous=False, status=config.REPR_STATUS_SCHEDULED, source_text="10:15 Le Bal des Oiseaux Fantômes",
    )

    payload_2025 = exporter.export_spectacles(conn, 2025)
    payload_2026 = exporter.export_spectacles(conn, 2026)

    assert {s["slug"] for s in payload_2025["spectacles"]} == {"les-vikings"}
    assert {s["slug"] for s in payload_2026["spectacles"]} == {"les-vikings", "le-bal-des-oiseaux-fantomes"}


def test_export_spectacles_does_not_embed_history_in_the_main_listing(conn, tmp_path, monkeypatch):
    # L'historique journalier détaillé (un point par jour) alourdissait
    # spectacles.json de plusieurs centaines de Ko pour rien : seul le
    # panneau de détail d'UN spectacle en a besoin à la fois (voir
    # export_spectacles, _spectacle_history_dir).
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2026-08-26")

    payload = exporter.export_spectacles(conn, 2026)

    assert "history" not in payload["spectacles"][0]
    assert "stats" in payload["spectacles"][0]  # le reste de la fiche (sans l'historique) reste là


def test_export_spectacles_writes_a_separate_history_file_per_spectacle(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2026-08-26")

    exporter.export_spectacles(conn, 2026)

    history_path = tmp_path / "history" / "2026" / "spectacle-history" / "les-vikings.json"
    assert history_path.exists()
    payload = json.loads(history_path.read_text(encoding="utf-8"))
    assert payload["slug"] == "les-vikings"
    assert payload["history"] == [{"date": "2026-08-26", "count": 1, "starts": ["11:30"], "ranges": []}]


def test_export_spectacles_global_history_dir_is_isolated_by_config(conn, tmp_path, monkeypatch):
    # Le fichier global (season_year=None) utilise SPECTACLE_HISTORY_DIR, un
    # chemin dédié — pas HISTORY_JSON_DIR — pour rester isolable dans les
    # tests sans dépendre d'un autre réglage déjà monkeypatché par ailleurs.
    monkeypatch.setattr(config, "SPECTACLES_JSON", tmp_path / "spectacles.json")
    monkeypatch.setattr(config, "SPECTACLE_HISTORY_DIR", tmp_path / "spectacle-history")
    _add_day(conn, "2026-08-26")

    exporter.export_spectacles(conn)

    assert (tmp_path / "spectacle-history" / "les-vikings.json").exists()


def test_export_per_year_views_skips_a_season_not_yet_started(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")
    database.set_season_dates(conn, 2027, start_date="2027-04-01", end_date="2027-11-01")
    _add_day(conn, "2026-08-01")

    processed = exporter.export_per_year_views(conn, today="2026-08-27")

    assert processed == [2026]
    assert (tmp_path / "history" / "2026" / "stats.json").exists()
    assert (tmp_path / "history" / "2026" / "spectacles.json").exists()
    assert not (tmp_path / "history" / "2027").exists()


def test_export_schedule_index_builds_compact_days_string(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2026-08-26")
    # Une 2e séance de Les Vikings le même jour, pour vérifier le tri et la
    # jonction par virgule de plusieurs créneaux.
    date_row = database.get_active_date(conn, "2026-08-26")
    spectacle_id = database.get_or_create_spectacle(conn, name="Les Vikings", slug="les-vikings", category="spectacle")
    database.insert_representation(
        conn, date_id=date_row["id"], spectacle_id=spectacle_id, start_time="16:00", end_time=None,
        is_continuous=False, status=config.REPR_STATUS_SCHEDULED, source_text="16:00 Les Vikings",
    )

    payload = exporter.export_schedule_index(conn, 2026)

    assert payload["season"] == 2026
    entry = payload["spectacles"]["les-vikings"]
    assert entry["name"] == "Les Vikings"
    assert entry["category"] == "spectacle"
    assert entry["days"] == {"2026-08-26": "11:30,16:00"}
    assert entry["durations"]["11:30"] == config.DEFAULT_SHOW_DURATION_MINUTES
    assert payload["excluded_dates"] == []
    assert (tmp_path / "history" / "2026" / "schedule-index.json").exists()


def test_export_schedule_index_uses_ranges_for_continuous_shows(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    season_id = database.get_or_create_season(conn, 2026)
    date_id, _ = database.create_date_version(
        conn, date_str="2026-08-26", season_id=season_id, source_url="https://example.test",
        source_file=None, source_hash="hash", retrieved_at=now_iso(), program_published_at=None, status="ok",
    )
    spectacle_id = database.get_or_create_spectacle(
        conn, name="La Renaissance du Château", slug="la-renaissance-du-chateau", category="spectacle_immersif"
    )
    database.insert_representation(
        conn, date_id=date_id, spectacle_id=spectacle_id, start_time="09:30", end_time="12:00",
        is_continuous=True, status=config.REPR_STATUS_SCHEDULED, source_text="continu",
    )

    payload = exporter.export_schedule_index(conn, 2026)

    assert payload["spectacles"]["la-renaissance-du-chateau"]["days"] == {"2026-08-26": "09:30-12:00"}
    # Pas de durée pour un accès continu (voir statistics.spectacle_start_durations).
    assert payload["spectacles"]["la-renaissance-du-chateau"]["durations"] == {}


def test_export_schedule_index_lists_closed_and_private_dates_as_excluded(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    _add_day(conn, "2026-08-26")
    _add_day(conn, "2026-08-27", status=config.DATE_STATUS_CLOSED_DAY)
    _add_day(conn, "2026-08-28", status=config.DATE_STATUS_PRIVATE_EVENT)

    payload = exporter.export_schedule_index(conn, 2026)

    assert payload["excluded_dates"] == ["2026-08-27", "2026-08-28"]
    # Un jour exclu ne doit apparaître dans AUCUN "days" de spectacle.
    assert "2026-08-27" not in payload["spectacles"]["les-vikings"]["days"]
    assert "2026-08-28" not in payload["spectacles"]["les-vikings"]["days"]


def test_export_schedule_index_never_predicts_an_ephemeral_show_outside_its_period(conn, tmp_path, monkeypatch):
    # Même règle que compute_spectacle_stats (active_periods) : un spectacle
    # éphémère ne doit apparaître dans l'index QUE pour les jours de sa
    # période, jamais pour un jour où il n'est en réalité pas programmé.
    known_path = tmp_path / "known_spectacles.json"
    known_path.write_text(json.dumps({
        "la-frairie-de-la-toussaint": {
            "name": "La Frairie de la Toussaint",
            "category": "spectacle",
            "aliases": ["La Frairie de la Toussaint"],
            "active_periods": [{"from": "2026-10-03", "to": "2026-10-31"}],
        }
    }), encoding="utf-8")
    monkeypatch.setattr(config, "KNOWN_SPECTACLES_PATH", known_path)
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    normalizer.clear_cache()
    try:
        season_id = database.get_or_create_season(conn, 2026)
        date_id, _ = database.create_date_version(
            conn, date_str="2026-08-26", season_id=season_id, source_url="https://example.test",
            source_file=None, source_hash="hash", retrieved_at=now_iso(), program_published_at=None, status="ok",
        )
        spectacle_id = database.get_or_create_spectacle(
            conn, name="La Frairie de la Toussaint", slug="la-frairie-de-la-toussaint", category="spectacle"
        )
        database.insert_representation(
            conn, date_id=date_id, spectacle_id=spectacle_id, start_time="14:00", end_time=None,
            is_continuous=False, status=config.REPR_STATUS_SCHEDULED, source_text="14:00 Frairie",
        )

        payload = exporter.export_schedule_index(conn, 2026)

        # 2026-08-26 est hors de la période active (octobre) : absent de
        # l'index, même si une représentation existe bel et bien en base
        # pour cette date précise (donnée réelle anormale, improbable, mais
        # la règle doit s'appliquer quoi qu'il arrive).
        assert "la-frairie-de-la-toussaint" not in payload["spectacles"]
    finally:
        normalizer.clear_cache()


def test_export_current_schedule_index_writes_the_global_path(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    monkeypatch.setattr(config, "SCHEDULE_INDEX_JSON", tmp_path / "schedule-index.json")
    _add_day(conn, "2026-08-26")
    # get_season_for_date cherche par PLAGE de dates : il faut que la
    # saison 2026 ait des dates renseignées pour que "today" y tombe.
    database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2026-11-08")

    payload = exporter.export_current_schedule_index(conn, today="2026-08-26")

    assert payload is not None
    assert payload["season"] == 2026
    assert (tmp_path / "schedule-index.json").exists()


def test_export_current_schedule_index_returns_none_outside_any_known_season(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    monkeypatch.setattr(config, "SCHEDULE_INDEX_JSON", tmp_path / "schedule-index.json")
    # Aucune saison n'a de dates renseignées ici (pas de set_season_dates) :
    # get_season_for_date ne peut rien affirmer -> pas de saison "courante".
    assert exporter.export_current_schedule_index(conn, today="2026-08-26") is None
    assert not (tmp_path / "schedule-index.json").exists()


def test_export_calendar_copies_the_config_file(tmp_path, monkeypatch):
    source = tmp_path / "calendar.json"
    source.write_text(json.dumps({
        "_comment": "ignored",
        "source": "Test",
        "school_holidays": [{"name": "Test", "start": "2026-01-01", "end": "2026-01-05"}],
        "public_holidays": ["2026-01-01"],
    }), encoding="utf-8")
    dest = tmp_path / "out" / "calendar.json"
    monkeypatch.setattr(config, "CALENDAR_CONFIG_PATH", source)
    monkeypatch.setattr(config, "CALENDAR_JSON", dest)
    calendar_config.clear_cache()
    try:
        payload = exporter.export_calendar()
        assert payload["source"] == "Test"
        assert "_comment" not in payload
        assert json.loads(dest.read_text(encoding="utf-8"))["source"] == "Test"
    finally:
        calendar_config.clear_cache()


def test_export_dates_counts_immersives_apart_from_shows(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATES_JSON", tmp_path / "dates.json")
    date_id = _add_day(conn, "2026-08-26")
    immersive_id = database.get_or_create_spectacle(
        conn, name="La Renaissance du Château", slug="la-renaissance-du-chateau", category="spectacle_immersif"
    )
    for start, end in (("09:30", "12:00"), ("14:30", "18:00")):
        database.insert_representation(
            conn, date_id=date_id, spectacle_id=immersive_id, start_time=start, end_time=end,
            is_continuous=True, status=config.REPR_STATUS_SCHEDULED, source_text="continu",
        )

    record = exporter.export_dates(conn)["dates"][0]

    assert record["representation_count"] == 3
    assert record["show_count"] == 1
    assert record["show_spectacle_count"] == 1
    assert record["immersive_count"] == 1


def test_export_spectacles_history_file_carries_durations(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    season_id = database.get_or_create_season(conn, 2026)
    date_id, _ = database.create_date_version(
        conn, date_str="2026-08-26", season_id=season_id, source_url="https://example.test",
        source_file=None, source_hash="hash", retrieved_at=now_iso(), program_published_at=None, status="ok",
    )
    spectacle_id = database.get_or_create_spectacle(
        conn, name="Les Vikings", slug="les-vikings", category="spectacle"
    )
    database.insert_representation(
        conn, date_id=date_id, spectacle_id=spectacle_id, start_time="11:30", end_time="11:56",
        is_continuous=False, status=config.REPR_STATUS_SCHEDULED, source_text="11:30 Les Vikings",
    )

    exporter.export_spectacles(conn, 2026)

    payload = json.loads((tmp_path / "history" / "2026" / "spectacle-history" / "les-vikings.json").read_text(encoding="utf-8"))
    assert payload["durations"] == {"11:30": 26}


def test_former_names_are_exposed_and_resolved(tmp_path, monkeypatch):
    known = tmp_path / "known.json"
    known.write_text(json.dumps({
        "la-frairie": {"name": "La Frairie", "category": "spectacle", "aliases": [], "former_names": ["Frairie 2025"]},
    }), encoding="utf-8")
    monkeypatch.setattr(config, "KNOWN_SPECTACLES_PATH", known)
    normalizer._load_known_spectacles.cache_clear() if hasattr(normalizer._load_known_spectacles, "cache_clear") else None
    normalizer._build_alias_index.cache_clear()
    try:
        assert normalizer.get_former_names("la-frairie") == ["Frairie 2025"]
        assert normalizer.resolve_spectacle("FRAIRIE 2025").slug == "la-frairie"
    finally:
        normalizer._build_alias_index.cache_clear()


def _log(conn, status, finished_at):
    log_id = database.log_collection_start(conn, "https://example.test")
    conn.execute(
        "UPDATE collection_logs SET finished_at = ?, status = ? WHERE id = ?", (finished_at, status, log_id)
    )


def test_export_meta_uses_latest_real_check_across_old_and_new_formats(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "META_JSON", tmp_path / "meta.json")
    _log(conn, "success", "2026-12-29T19:00:00")
    _log(conn, "no_change", "2026-12-29T21:14:56+01:00")  # = 20:14:56 UTC, plus récent
    _log(conn, "error", "2026-12-29T22:00:00+00:00")
    _log(conn, "out_of_season", "2026-12-29T23:00:00+00:00")
    exporter.export_meta(conn)
    assert json.loads(config.META_JSON.read_text(encoding="utf-8")) == {"last_checked_at": "2026-12-29T20:14:56+00:00"}


def test_export_meta_is_untouched_by_a_plain_export(conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "META_JSON", tmp_path / "meta.json")
    assert exporter.export_meta(conn) is None
    assert not config.META_JSON.exists()
    _log(conn, "success", "2026-12-29T19:00:00")
    exporter.export_meta(conn)
    before = config.META_JSON.read_bytes()
    exporter.export_meta(conn)
    assert config.META_JSON.read_bytes() == before
