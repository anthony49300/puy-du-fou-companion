"""Tests de src.statistics (statistiques globales/avancées) et smoke-test
de src.exporter (validité des JSON générés pour le frontend)."""

import json

import pytest

from src import config, database, exporter, normalizer, season_config, statistics
from src.models import now_iso


@pytest.fixture(autouse=True)
def _isolate_seasons_config(tmp_path, monkeypatch):
    # Isole ces tests du vrai data/seasons.json (dont le contenu réel
    # change une fois des dates de saison renseignées) : sans ça, les
    # tests d'export ici deviennent instables au grès du contenu réel du
    # fichier (voir tests/test_exporter.py pour la même précaution).
    monkeypatch.setattr(config, "SEASONS_CONFIG_PATH", tmp_path / "seasons-unused.json")
    season_config.clear_cache()
    yield
    season_config.clear_cache()


@pytest.fixture()
def conn(tmp_path):
    db_path = tmp_path / "test.db"
    connection = database.get_connection(db_path)
    database.init_db(connection)
    yield connection
    connection.close()


def _add_day(conn, date_str, entries, *, status="ok"):
    """entries: list of (name, slug, category, start, end, is_continuous, rep_status)"""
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
    for name, slug, category, start, end, is_continuous, rep_status in entries:
        spectacle_id = database.get_or_create_spectacle(conn, name=name, slug=slug, category=category)
        database.insert_representation(
            conn, date_id=date_id, spectacle_id=spectacle_id, start_time=start, end_time=end,
            is_continuous=is_continuous, status=rep_status, source_text=f"{start} {name}",
        )
    return date_id


@pytest.fixture()
def _with_active_periods(tmp_path, monkeypatch):
    """Remplace known_spectacles.json par un contenu de test définissant des
    `active_periods` (voir data/known_spectacles.json)."""
    def _apply(config_dict):
        path = tmp_path / "known-with-periods.json"
        path.write_text(json.dumps(config_dict), encoding="utf-8")
        monkeypatch.setattr(config, "KNOWN_SPECTACLES_PATH", path)
        normalizer.clear_cache()
    yield _apply
    normalizer.clear_cache()


@pytest.fixture()
def sample_conn(conn):
    _add_day(conn, "2026-08-25", [
        ("Les Vikings", "les-vikings", "spectacle", "11:30", None, False, config.REPR_STATUS_SCHEDULED),
        ("Le Dernier Panache", "le-dernier-panache", "spectacle", "10:00", "10:30", False, config.REPR_STATUS_SCHEDULED),
        ("Les Orgues de Feu", "les-orgues-de-feu", "spectacle_nocturne", "22:30", None, False, config.REPR_STATUS_SCHEDULED),
    ])
    _add_day(conn, "2026-08-26", [
        ("Les Vikings", "les-vikings", "spectacle", "11:30", None, False, config.REPR_STATUS_SCHEDULED),
        ("Les Vikings", "les-vikings", "spectacle", "16:00", None, False, config.REPR_STATUS_SCHEDULED),
        ("Le Secret de la Lance", "le-secret-de-la-lance", "spectacle", "14:00", None, False, config.REPR_STATUS_SCHEDULED),
        ("Les Orgues de Feu", "les-orgues-de-feu", "spectacle_nocturne", "22:30", None, False, config.REPR_STATUS_SCHEDULED),
    ])
    return conn


def test_compute_global_stats_totals(sample_conn):
    stats = statistics.compute_global_stats(sample_conn)
    assert stats["total_spectacles"] == 4
    assert stats["total_representations"] == 7
    assert stats["nocturnal_count"] == 2  # les-orgues-de-feu x2 (catégorie nocturne)


def test_compute_global_stats_excludes_private_event_day(sample_conn):
    # Une privatisation gonflerait les totaux globaux (pas seulement les
    # stats par spectacle, voir test_compute_spectacle_stats_excludes_
    # private_event_days) si ses représentations n'étaient pas exclues en
    # amont, dans database.get_all_active_representations.
    _add_day(sample_conn, "2026-08-27", [
        ("Les Vikings", "les-vikings", "spectacle", "20:00", None, False, config.REPR_STATUS_SCHEDULED),
    ], status=config.DATE_STATUS_PRIVATE_EVENT)

    stats = statistics.compute_global_stats(sample_conn)

    assert stats["total_representations"] == 7  # pas 8 : la privatisation est exclue


def test_compute_global_stats_min_max_per_day(sample_conn):
    stats = statistics.compute_global_stats(sample_conn)
    assert stats["min_per_day"] == {"date": "2026-08-25", "count": 3}
    assert stats["max_per_day"] == {"date": "2026-08-26", "count": 4}


def test_compute_global_stats_most_represented(sample_conn):
    stats = statistics.compute_global_stats(sample_conn)
    top = stats["most_represented"][0]
    assert top["slug"] == "les-vikings"
    assert top["count"] == 3


def test_compute_spectacle_stats_history_covers_all_active_dates(sample_conn):
    stats = statistics.compute_spectacle_stats(sample_conn, "les-vikings")
    assert stats is not None
    assert stats["stats"]["total_representations"] == 3
    assert stats["stats"]["days_present"] == 2
    assert len(stats["history"]) == 2  # une entrée par date active


def test_compute_spectacle_stats_history_includes_sorted_starts(sample_conn):
    # Les Vikings joue à 11:30 ET 16:00 le 2026-08-26 (voir sample_conn) :
    # `starts` doit lister les deux, triés, sans toucher à `count`.
    stats = statistics.compute_spectacle_stats(sample_conn, "les-vikings")
    by_date = {h["date"]: h for h in stats["history"]}
    assert by_date["2026-08-26"]["count"] == 2
    assert by_date["2026-08-26"]["starts"] == ["11:30", "16:00"]
    assert by_date["2026-08-26"]["ranges"] == []
    # 2026-08-25 : une seule séance (11:30), pas de "jour vide" dans ce fixture.
    assert by_date["2026-08-25"]["starts"] == ["11:30"]


def test_compute_spectacle_stats_history_has_empty_starts_on_an_absent_day(sample_conn):
    # Un jour actif où le spectacle ne joue pas (days_absent) doit avoir une
    # entrée d'historique avec count=0 et des listes vides, pas une entrée
    # manquante ni une erreur.
    stats = statistics.compute_spectacle_stats(sample_conn, "le-secret-de-la-lance")
    by_date = {h["date"]: h for h in stats["history"]}
    assert by_date["2026-08-25"]["count"] == 0
    assert by_date["2026-08-25"]["starts"] == []
    assert by_date["2026-08-25"]["ranges"] == []


def test_compute_spectacle_stats_history_includes_ranges_for_continuous_shows(sample_conn):
    _add_day(sample_conn, "2026-08-28", [
        ("La Renaissance du Château", "la-renaissance-du-chateau", "spectacle_immersif", "09:30", "12:00", True, config.REPR_STATUS_SCHEDULED),
        ("La Renaissance du Château", "la-renaissance-du-chateau", "spectacle_immersif", "14:30", "16:45", True, config.REPR_STATUS_SCHEDULED),
    ])
    stats = statistics.compute_spectacle_stats(sample_conn, "la-renaissance-du-chateau")
    by_date = {h["date"]: h for h in stats["history"]}
    assert by_date["2026-08-28"]["count"] == 2
    assert by_date["2026-08-28"]["starts"] == []
    assert by_date["2026-08-28"]["ranges"] == ["09:30-12:00", "14:30-16:45"]


def test_spectacle_start_durations_picks_the_most_frequent_duration(sample_conn):
    # Les Vikings à 11:30 : sans end_time (-> durée par défaut, 25 min) les
    # deux jours existants du fixture, contre 20 min explicites un 3e jour
    # -> le défaut, majoritaire, l'emporte.
    _add_day(sample_conn, "2026-08-27", [
        ("Les Vikings", "les-vikings", "spectacle", "11:30", "11:50", False, config.REPR_STATUS_SCHEDULED),
    ])
    valid_dates = {"2026-08-25", "2026-08-26", "2026-08-27"}
    durations = statistics.spectacle_start_durations(sample_conn, "les-vikings", valid_dates)
    assert durations["11:30"] == config.DEFAULT_SHOW_DURATION_MINUTES
    assert durations["16:00"] == config.DEFAULT_SHOW_DURATION_MINUTES


def test_spectacle_start_durations_ignores_dates_outside_valid_dates(sample_conn):
    durations = statistics.spectacle_start_durations(sample_conn, "les-vikings", {"2026-08-25"})
    assert "16:00" not in durations  # seule séance du 26, hors de valid_dates ici
    assert durations["11:30"] == config.DEFAULT_SHOW_DURATION_MINUTES


def test_spectacle_start_durations_excludes_continuous_shows(sample_conn):
    _add_day(sample_conn, "2026-08-28", [
        ("La Renaissance du Château", "la-renaissance-du-chateau", "spectacle_immersif", "09:30", "12:00", True, config.REPR_STATUS_SCHEDULED),
    ])
    durations = statistics.spectacle_start_durations(sample_conn, "la-renaissance-du-chateau", {"2026-08-28"})
    assert durations == {}


def test_compute_spectacle_stats_unknown_slug_returns_none(sample_conn):
    assert statistics.compute_spectacle_stats(sample_conn, "spectacle-inexistant") is None


def test_compute_spectacle_stats_ignores_park_closed_days(sample_conn):
    # Un jour où le parc entier est fermé n'est "absent" pour AUCUN
    # spectacle en particulier : il ne doit ni gonfler days_absent, ni
    # apparaître dans l'historique journalier.
    _add_day(sample_conn, "2026-08-27", [], status=config.DATE_STATUS_CLOSED_DAY)
    stats = statistics.compute_spectacle_stats(sample_conn, "les-vikings")
    assert stats["stats"]["days_present"] == 2
    assert stats["stats"]["days_absent"] == 0  # et non 1 à cause du jour fermé
    assert len(stats["history"]) == 2
    assert all(h["date"] != "2026-08-27" for h in stats["history"])


def test_compute_spectacle_stats_excludes_private_event_days(sample_conn):
    # Une privatisation (DATE_STATUS_PRIVATE_EVENT) a de VRAIES
    # représentations (contrairement à closed_day, toujours vide) : elles ne
    # doivent ni compter dans total_representations/days_present, ni
    # apparaître dans l'historique — sans quoi une privatisation fausserait
    # les stats du spectacle concerné tout en restant invisible du graphique.
    _add_day(sample_conn, "2026-08-27", [
        ("Les Vikings", "les-vikings", "spectacle", "20:00", None, False, config.REPR_STATUS_SCHEDULED),
    ], status=config.DATE_STATUS_PRIVATE_EVENT)

    stats = statistics.compute_spectacle_stats(sample_conn, "les-vikings")

    assert stats["stats"]["days_present"] == 2  # pas 3 : le 27 (privatisation) est exclu
    assert stats["stats"]["total_representations"] == 3  # pas 4 (3 normales + 1 pendant la privatisation)
    assert len(stats["history"]) == 2
    assert all(h["date"] != "2026-08-27" for h in stats["history"])


def test_compute_spectacle_stats_scoped_to_a_season_excludes_other_years(sample_conn):
    # Une autre saison (2025) avec les mêmes horaires ne doit pas gonfler
    # les stats 2026, ni l'inverse (voir la demande d'un sélecteur d'année
    # une fois plusieurs saisons en base).
    _add_day(sample_conn, "2025-08-25", [
        ("Les Vikings", "les-vikings", "spectacle", "11:30", None, False, config.REPR_STATUS_SCHEDULED),
    ])

    stats_2026 = statistics.compute_spectacle_stats(sample_conn, "les-vikings", season_year=2026)
    stats_2025 = statistics.compute_spectacle_stats(sample_conn, "les-vikings", season_year=2025)

    assert stats_2026["stats"]["total_representations"] == 3  # inchangé, le jour de 2025 est exclu
    assert stats_2026["stats"]["days_present"] == 2
    assert stats_2025["stats"]["total_representations"] == 1
    assert stats_2025["stats"]["days_present"] == 1


def test_compute_spectacle_stats_restricts_absence_to_the_configured_active_period(sample_conn, _with_active_periods):
    # Spectacle éphémère (Toussaint/Noël) : sa période ne couvre que le 27,
    # les jours 25/26 (hors période) ne doivent pas compter comme absence.
    _with_active_periods({
        "la-toussaint-fantastique": {
            "name": "La Toussaint Fantastique",
            "category": "spectacle",
            "aliases": [],
            "active_periods": [{"from": "2026-08-27", "to": "2026-08-27"}],
        }
    })
    _add_day(sample_conn, "2026-08-27", [
        ("La Toussaint Fantastique", "la-toussaint-fantastique", "spectacle", "20:00", None, False, config.REPR_STATUS_SCHEDULED),
    ])

    stats = statistics.compute_spectacle_stats(sample_conn, "la-toussaint-fantastique")

    assert stats["stats"]["days_present"] == 1
    assert stats["stats"]["days_absent"] == 0  # et non 2 (25 et 26, hors période)
    assert len(stats["history"]) == 1


def test_compute_spectacle_stats_exposes_active_periods_for_the_badge(sample_conn, _with_active_periods):
    _with_active_periods({
        "la-toussaint-fantastique": {
            "name": "La Toussaint Fantastique",
            "category": "spectacle",
            "aliases": [],
            "active_periods": [
                {"from": "2025-10-03", "to": "2025-11-01"},
                {"from": "2026-08-27", "to": "2026-08-27"},
            ],
        }
    })
    _add_day(sample_conn, "2026-08-27", [
        ("La Toussaint Fantastique", "la-toussaint-fantastique", "spectacle", "20:00", None, False, config.REPR_STATUS_SCHEDULED),
    ])

    global_stats = statistics.compute_spectacle_stats(sample_conn, "la-toussaint-fantastique")
    scoped_2026 = statistics.compute_spectacle_stats(sample_conn, "la-toussaint-fantastique", season_year=2026)
    scoped_2025 = statistics.compute_spectacle_stats(sample_conn, "la-toussaint-fantastique", season_year=2025)

    assert len(global_stats["active_periods"]) == 2  # vue globale : toutes les périodes
    assert scoped_2026["active_periods"] == [{"from": "2026-08-27", "to": "2026-08-27"}]
    assert scoped_2025["active_periods"] == [{"from": "2025-10-03", "to": "2025-11-01"}]


def test_compute_spectacle_stats_active_periods_empty_for_a_permanent_spectacle(sample_conn):
    stats = statistics.compute_spectacle_stats(sample_conn, "les-vikings")
    assert stats["active_periods"] == []


def test_compute_spectacle_stats_ignores_an_active_period_from_another_season(sample_conn, _with_active_periods):
    # Régression : un spectacle retiré une SEULE année (ex: Bal des Oiseaux
    # Fantômes, arrêté après le 02/11/2025 mais aussi après le 01/11/2026,
    # une période par saison) ne doit pas voir son historique 2025 vidé par
    # la période configurée pour 2026. Avant le fix, active_periods était
    # appliqué tel quel (toutes années confondues) à all_active_dates : la
    # période 2026 ne recoupant AUCUNE date de 2025, all_active_dates (donc
    # history) tombait à 0 malgré une vraie représentation ce jour-là.
    _add_day(sample_conn, "2025-08-25", [
        ("Les Vikings", "les-vikings", "spectacle", "11:30", None, False, config.REPR_STATUS_SCHEDULED),
    ])
    _with_active_periods({
        "les-vikings": {
            "name": "Les Vikings",
            "category": "spectacle",
            "aliases": ["Les Vikings"],
            "active_periods": [{"from": "2026-04-04", "to": "2026-08-25"}],
        }
    })

    stats_2025 = statistics.compute_spectacle_stats(sample_conn, "les-vikings", season_year=2025)

    assert stats_2025["active_periods"] == []  # la période 2026 ne s'applique pas à la vue 2025
    assert stats_2025["stats"]["days_present"] == 1
    assert len(stats_2025["history"]) == 1  # et non 0 (voir la régression ci-dessus)


def test_periods_follow_the_season_across_new_year(conn, _with_active_periods):
    rep = ("20:00", None, False, config.REPR_STATUS_SCHEDULED)
    database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")
    database.set_season_dates(conn, 2027, start_date="2027-03-27", end_date="2028-01-02")
    noel = ("Noël", "noel", "spectacle", *rep)
    ete = ("Été", "ete", "spectacle", *rep)
    _add_day(conn, "2026-08-01", [ete])
    _add_day(conn, "2027-01-02", [noel])
    _add_day(conn, "2027-04-01", [ete])
    database.reattach_dates_to_seasons(conn)
    _with_active_periods({
        "noel": {"name": "Noël", "category": "spectacle", "aliases": [], "active_periods": [{"from": "2026-12-18", "to": "2027-01-03"}]},
        "ete": {"name": "Été", "category": "spectacle", "aliases": [], "active_periods": [{"from": "2026-04-04", "to": "2026-11-01"}]},
    })

    noel_2026 = statistics.compute_spectacle_stats(conn, "noel", 2026)
    assert [h["date"] for h in noel_2026["history"]] == ["2027-01-02"]
    assert statistics.compute_spectacle_stats(conn, "noel", 2027)["active_periods"] == []
    # A January day of season 2026 is outside the run of a summer show.
    assert statistics.compute_spectacle_stats(conn, "ete", 2026)["stats"]["days_absent"] == 0
    assert [h["date"] for h in statistics.compute_spectacle_stats(conn, "ete")["history"]] == ["2026-08-01", "2027-04-01"]


def test_compute_spectacle_stats_global_view_keeps_years_without_a_configured_period(sample_conn, _with_active_periods):
    # Régression constatée en pratique (Le Grand Carillon, qui ne joue pas
    # pendant Noël SEULEMENT à partir de 2026) : sur la vue GLOBALE (toutes
    # saisons, season_year=None), ajouter une période pour une seule année
    # ne doit pas vider l'historique des AUTRES années qui n'en ont aucune —
    # ces années restent illimitées, pas exclues par défaut.
    _add_day(sample_conn, "2025-08-25", [
        ("Les Vikings", "les-vikings", "spectacle", "11:30", None, False, config.REPR_STATUS_SCHEDULED),
    ])
    _with_active_periods({
        "les-vikings": {
            "name": "Les Vikings",
            "category": "spectacle",
            "aliases": ["Les Vikings"],
            # Aucune période pour 2025 : seule 2026 en a une.
            "active_periods": [{"from": "2026-04-04", "to": "2026-08-26"}],
        }
    })

    stats_global = statistics.compute_spectacle_stats(sample_conn, "les-vikings")

    dates_in_history = {h["date"] for h in stats_global["history"]}
    assert "2025-08-25" in dates_in_history  # pas vidé par la période 2026 (régression)
    assert "2026-08-25" in dates_in_history
    assert "2026-08-26" in dates_in_history  # dans la période 2026 (bornes incluses)


def test_hourly_distribution(sample_conn):
    dist = statistics.hourly_distribution(sample_conn)
    hours = {d["hour"]: d["count"] for d in dist}
    assert hours["11:00"] == 2  # 11h30 x2 jours
    assert hours["22:00"] == 2  # les orgues de feu x2 jours


def test_rarely_programmed(sample_conn):
    rare = statistics.rarely_programmed(sample_conn, max_days_present=1)
    slugs = {r["slug"] for r in rare}
    assert "le-dernier-panache" in slugs
    assert "les-vikings" not in slugs  # présent 2 jours


def test_rarely_programmed_excludes_a_spectacle_with_a_configured_active_period(sample_conn, _with_active_periods):
    # Un spectacle éphémère présent 1 seul jour n'est pas "rare" par
    # accident : sa rareté est voulue (active_periods configurée).
    _with_active_periods({
        "la-toussaint-fantastique": {
            "name": "La Toussaint Fantastique",
            "category": "spectacle",
            "aliases": [],
            "active_periods": [{"from": "2026-08-27", "to": "2026-08-27"}],
        }
    })
    _add_day(sample_conn, "2026-08-27", [
        ("La Toussaint Fantastique", "la-toussaint-fantastique", "spectacle", "20:00", None, False, config.REPR_STATUS_SCHEDULED),
    ])

    rare = statistics.rarely_programmed(sample_conn, max_days_present=1)

    assert "la-toussaint-fantastique" not in {r["slug"] for r in rare}


def test_co_programmed_spectacles(sample_conn):
    co = statistics.co_programmed_spectacles(sample_conn, "les-vikings")
    slugs = {c["slug"] for c in co}
    assert "les-orgues-de-feu" in slugs  # programmé les mêmes jours que Les Vikings


def test_compare_dates_absent_vs_other(sample_conn):
    comparison = statistics.compare_dates(sample_conn, "2026-08-25", "2026-08-26")
    # "date1.missing_here_present_other" = présent le 26 (date2) mais absent le 25 (date1).
    # "Le Dernier Panache" est présent le 25 mais absent le 26 : il doit donc
    # apparaître dans la liste symétrique, celle de date2.
    assert "le-secret-de-la-lance" in comparison["date1"]["missing_here_present_other"]
    assert "le-dernier-panache" in comparison["date2"]["missing_here_present_other"]


def test_find_schedule_conflicts_detects_overlap():
    shows = [
        statistics.ScheduledShow(slug="a", name="A", start="10:00", end="10:30"),
        statistics.ScheduledShow(slug="b", name="B", start="10:15", end="10:45"),
        statistics.ScheduledShow(slug="c", name="C", start="11:00", end="11:30"),
    ]
    conflicts = statistics.find_schedule_conflicts(shows)
    conflicting_slugs = {(c[0].slug, c[1].slug) for c in conflicts}
    assert ("a", "b") in conflicting_slugs
    assert not any("c" in pair for pair in conflicting_slugs)


def test_max_shows_schedulable_picks_non_overlapping_maximum():
    shows = [
        statistics.ScheduledShow(slug="a", name="A", start="10:00", end="10:30"),
        statistics.ScheduledShow(slug="b", name="B", start="10:15", end="10:45"),
        statistics.ScheduledShow(slug="c", name="C", start="10:30", end="11:00"),
    ]
    selected = statistics.max_shows_schedulable(shows)
    # a (10:00-10:30) puis c (10:30-11:00) : 2 spectacles compatibles, mieux que b seul.
    assert [s.slug for s in selected] == ["a", "c"]


# ---------------------------------------------------------------------------
# Smoke-test de l'export JSON (validité + cohérence avec le contrat frontend)
# ---------------------------------------------------------------------------

def test_export_all_produces_valid_json(sample_conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "META_JSON", tmp_path / "meta.json")
    monkeypatch.setattr(config, "SEASONS_JSON", tmp_path / "seasons.json")
    monkeypatch.setattr(config, "CALENDAR_JSON", tmp_path / "calendar.json")
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")
    monkeypatch.setattr(config, "SPECTACLES_JSON", tmp_path / "spectacles.json")
    monkeypatch.setattr(config, "DATES_JSON", tmp_path / "dates.json")
    monkeypatch.setattr(config, "STATS_JSON", tmp_path / "stats.json")
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    monkeypatch.setattr(config, "SPECTACLE_HISTORY_DIR", tmp_path / "spectacle-history")

    summary = exporter.export_all(sample_conn, reference_date="2026-08-26")
    assert summary["dates_count"] == 2
    assert summary["history_files"] == 2

    today = json.loads((tmp_path / "today.json").read_text(encoding="utf-8"))
    assert today["date"] == "2026-08-26"
    assert today["status"] in config.DATE_STATUSES
    assert isinstance(today["spectacles"], list)
    assert today["nocturne"] is not None

    spectacles = json.loads((tmp_path / "spectacles.json").read_text(encoding="utf-8"))
    assert set(config.CATEGORIES.keys()) == set(spectacles["categories"])

    dates = json.loads((tmp_path / "dates.json").read_text(encoding="utf-8"))
    assert len(dates["dates"]) == 2

    stats = json.loads((tmp_path / "stats.json").read_text(encoding="utf-8"))
    assert "global" in stats and "charts" in stats and "by_season" in stats


def test_export_today_falls_back_to_latest_when_reference_missing(sample_conn, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "TODAY_JSON", tmp_path / "today.json")
    payload = exporter.export_today(sample_conn, reference_date="2099-01-01")
    assert payload["status"] == config.DATE_STATUS_STALE
    assert payload["date"] == "2026-08-26"  # dernière date active connue
    assert payload["spectacles"]  # jamais vide alors que des données existent
