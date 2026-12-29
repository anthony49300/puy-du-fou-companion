"""Tests du module src.collector (orchestration collecte -> base).

Utilise un SourceAdapter factice (pas de vrai réseau) pour rester rapide et
déterministe.
"""
import json
from datetime import date, timedelta

import pytest

from src import collector as collector_module
from src import config, database, exporter, manual_representations, planned_closures, season_config
from src.collector import Collector, FetchResult, SourceAdapter
from tests.fixtures import SAMPLE_SCHEDULE_HTML, build_schedule_html


@pytest.fixture(autouse=True)
def _isolate_seasons_config(tmp_path, monkeypatch):
    # Isole ces tests du vrai data/seasons.json (dont le contenu réel
    # changera une fois des dates de saison renseignées) : sans ça, la
    # synchronisation automatique dans Collector.collect() pourrait
    # écraser les dates posées directement en base par ces tests.
    monkeypatch.setattr(config, "SEASONS_CONFIG_PATH", tmp_path / "seasons-unused.json")
    season_config.clear_cache()
    yield
    season_config.clear_cache()


@pytest.fixture(autouse=True)
def _isolate_planned_closures(tmp_path, monkeypatch):
    # Même précaution que ci-dessus pour data/planned_closures.json : son
    # contenu réel évoluera au fil des saisons, les tests ne doivent pas en
    # dépendre.
    monkeypatch.setattr(config, "PLANNED_CLOSURES_PATH", tmp_path / "planned-closures-unused.json")
    planned_closures.clear_cache()
    yield
    planned_closures.clear_cache()


@pytest.fixture(autouse=True)
def _isolate_known_private_events(tmp_path, monkeypatch):
    # Même précaution pour data/known_private_events.json : son contenu réel
    # évoluera au fil des privatisations confirmées, les tests ne doivent pas
    # en dépendre.
    monkeypatch.setattr(config, "KNOWN_PRIVATE_EVENTS_PATH", tmp_path / "known-private-events-unused.json")
    planned_closures.clear_known_private_events_cache()
    yield
    planned_closures.clear_known_private_events_cache()


@pytest.fixture(autouse=True)
def _isolate_manual_representations(tmp_path, monkeypatch):
    # Même précaution pour data/manual_representations.json : son contenu
    # réel évoluera au fil des saisies, les tests ne doivent pas en dépendre.
    monkeypatch.setattr(config, "MANUAL_REPRESENTATIONS_PATH", tmp_path / "manual-representations-unused.json")
    manual_representations.clear_cache()
    yield
    manual_representations.clear_cache()


class _FailIfCalledAdapter(SourceAdapter):
    """Adapter qui échoue le test si `fetch` est appelé : utilisé pour
    prouver qu'un cas (ex: hors saison) court-circuite bien la récupération
    réseau plutôt que de simplement échouer après coup."""

    source_url = "https://example.test/should-not-be-called"

    def fetch(self, target_date):
        pytest.fail("fetch() n'aurait pas dû être appelé (devrait être court-circuité).")


@pytest.fixture()
def db_path(tmp_path):
    return tmp_path / "test.db"


def test_collect_skips_network_when_outside_known_season(db_path):
    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")

    outcome = Collector(adapter=_FailIfCalledAdapter(), db_path=db_path).collect(date(2026, 12, 25))

    assert outcome.status == config.DATE_STATUS_OUT_OF_SEASON
    assert outcome.date_str == "2026-12-25"
    assert "hors saison" in outcome.message.lower() or "2026-04-11" in outcome.message


def test_collect_attempts_network_when_inside_known_season(db_path):
    class _FakeAdapter(SourceAdapter):
        source_url = "https://example.test/fake"
        called = False

        def fetch(self, target_date):
            _FakeAdapter.called = True
            raise RuntimeError("réseau volontairement en échec pour ce test")

    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")

    Collector(adapter=_FakeAdapter(), db_path=db_path).collect(date(2026, 8, 27))

    assert _FakeAdapter.called is True


def test_collect_attempts_network_when_season_dates_unknown(db_path):
    """Aucune date de saison renseignée -> comportement inchangé (on tente
    quand même la collecte, pas de régression pour les saisons sans dates
    configurées)."""
    class _FakeAdapter(SourceAdapter):
        source_url = "https://example.test/fake"
        called = False

        def fetch(self, target_date):
            _FakeAdapter.called = True
            raise RuntimeError("réseau volontairement en échec pour ce test")

    Collector(adapter=_FakeAdapter(), db_path=db_path).collect(date(2026, 12, 25))

    assert _FakeAdapter.called is True


def test_collect_out_of_season_does_not_create_date_row(db_path):
    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-11", end_date="2026-11-08")

    Collector(adapter=_FailIfCalledAdapter(), db_path=db_path).collect(date(2026, 12, 25))

    with database.connect(db_path) as conn:
        assert database.get_active_date(conn, "2026-12-25") is None


def test_collect_handles_season_spanning_new_year(db_path):
    """Cas réel : une saison peut chevaucher le nouvel an (ex: 'Noël au Puy
    du Fou' jusqu'en janvier). Une date de janvier doit être reconnue comme
    appartenant à la saison de l'année précédente (recherche par PLAGE de
    dates, pas par année calendaire de la date cible)."""
    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")

    class _FakeAdapter(SourceAdapter):
        source_url = "https://example.test/fake"
        called = False

        def fetch(self, target_date):
            _FakeAdapter.called = True
            raise RuntimeError("réseau volontairement en échec pour ce test")

    # 2027-01-02 est dans la saison 2026 (se termine le 2027-01-03) :
    # la collecte doit être tentée normalement, pas court-circuitée.
    Collector(adapter=_FakeAdapter(), db_path=db_path).collect(date(2027, 1, 2))
    assert _FakeAdapter.called is True


def test_early_january_is_stored_under_the_season_it_ends(db_path):
    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")
        database.set_season_dates(conn, 2027, start_date="2027-03-27", end_date="2028-01-02")
        years = {s["id"]: s["year"] for s in database.list_seasons(conn)}
        assert years[database.get_or_create_season_for_date(conn, "2027-01-01")] == 2026
        assert years[database.get_or_create_season_for_date(conn, "2027-03-27")] == 2027
        # Undated gap between two seasons: calendar year, as before.
        assert years[database.get_or_create_season_for_date(conn, "2027-02-01")] == 2027


def test_collect_short_circuits_after_a_season_spanning_new_year(db_path):
    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")

    # 2027-01-10 est réellement hors saison : doit être court-circuité.
    outcome = Collector(adapter=_FailIfCalledAdapter(), db_path=db_path).collect(date(2027, 1, 10))
    assert outcome.status == config.DATE_STATUS_OUT_OF_SEASON


def test_collect_flags_private_event_when_real_data_found_in_a_planned_gap(db_path, monkeypatch, tmp_path):
    """Cas réel (07-08/11/2026) : une date EN saison (voir data/seasons.json,
    une seule plage continue) mais dans un creux planifié (voir
    data/planned_closures.json, entre la fin de la saison principale et
    Noël) où de vraies représentations sont quand même publiées : signe
    d'une privatisation, pas d'une réouverture publique normale."""
    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")

    closures_path = tmp_path / "planned-closures.json"
    closures_path.write_text(
        json.dumps({"2026": [{"from": "2026-11-02", "to": "2026-12-17"}]}), encoding="utf-8"
    )
    monkeypatch.setattr(config, "PLANNED_CLOSURES_PATH", closures_path)
    planned_closures.clear_cache()

    html = build_schedule_html({
        "dates_open": ["2026-11-07"],
        "sections": {"wzobj:show1": "<span class='entity-number'>1</span>Les Vikings"},
        "events": {
            "2026-11-07": {
                "wzobj:show1": {
                    "duration": "26minutes",
                    "times": [{"start": {"hour": "11", "min": "30"}, "end": {"hour": 11, "min": 56}}],
                },
            },
        },
    })

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=html.encode("utf-8"), content_type="html", source_url=self.source_url)

    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 11, 7))

    assert outcome.status == config.DATE_STATUS_PRIVATE_EVENT
    assert outcome.representation_count == 1
    assert any("privatisation" in w.lower() for w in outcome.warnings)


def test_collect_keeps_closed_day_status_in_a_planned_gap_with_no_real_data(db_path, monkeypatch, tmp_path):
    """Dans le même creux planifié, un jour SANS représentation reste un
    closed_day normal (comportement inchangé) — le creux planifié ne change
    le statut QUE si de vraies données apparaissent malgré tout."""
    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")

    closures_path = tmp_path / "planned-closures.json"
    closures_path.write_text(
        json.dumps({"2026": [{"from": "2026-11-02", "to": "2026-12-17"}]}), encoding="utf-8"
    )
    monkeypatch.setattr(config, "PLANNED_CLOSURES_PATH", closures_path)
    planned_closures.clear_cache()

    empty_html = build_schedule_html({"dates_open": [], "events": {}, "sections": {}})

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=empty_html.encode("utf-8"), content_type="html", source_url=self.source_url)

    monkeypatch.setattr(collector_module, "today_paris", lambda: date(2026, 11, 4))
    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 11, 4))

    assert outcome.status == config.DATE_STATUS_CLOSED_DAY


def test_collect_flags_private_event_when_manually_confirmed_despite_no_real_data(db_path, monkeypatch, tmp_path):
    """Cas réel (09/12/2026) : la page officielle ne montre qu'une fermeture
    générique (0 représentation, comme un creux planifié normal), mais la
    date est confirmée à la main dans data/known_private_events.json — ce
    signal doit l'emporter, alors même que la détection automatique (voir
    test_collect_keeps_closed_day_status_in_a_planned_gap_with_no_real_data,
    qui ne se déclenche QUE si de vraies représentations apparaissent) ne
    peut rien distinguer ici."""
    with database.connect(db_path) as conn:
        database.set_season_dates(conn, 2026, start_date="2026-04-04", end_date="2027-01-03")

    events_path = tmp_path / "known-private-events.json"
    events_path.write_text(json.dumps({"dates": ["2026-12-09"]}), encoding="utf-8")
    monkeypatch.setattr(config, "KNOWN_PRIVATE_EVENTS_PATH", events_path)
    planned_closures.clear_known_private_events_cache()

    empty_html = build_schedule_html({"dates_open": [], "events": {}, "sections": {}})

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=empty_html.encode("utf-8"), content_type="html", source_url=self.source_url)

    monkeypatch.setattr(collector_module, "today_paris", lambda: date(2026, 12, 9))
    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 12, 9))

    assert outcome.status == config.DATE_STATUS_PRIVATE_EVENT
    assert any("confirmé manuellement" in w.lower() for w in outcome.warnings)


def test_collect_merges_manual_representations_with_scraped_data(db_path, monkeypatch, tmp_path):
    """Cas réel (18/12/2026) : deux spectacles de Noël ("Le Mystère de Noël",
    "Le Noël du Carillon") ne sont visibles que sur l'application mobile
    officielle, jamais sur la page "programme du jour" que lit le scraper —
    data/manual_representations.json comble ce trou, fusionné avec ce qui
    est réellement scrapé pour la même date plutôt que de le remplacer."""
    # Pas besoin de surcharger data/known_spectacles.json : "Le Mystère de
    # Noël" (manuel) et "Les Vikings" (scrapé) y sont déjà tous les deux
    # réellement configurés — éviter normalizer.clear_cache() ici, qui
    # polluerait son cache pour les tests suivants sans jamais le nettoyer.
    manual_path = tmp_path / "manual-representations.json"
    manual_path.write_text(json.dumps({
        "2026-12-18": [{"name": "Le Mystère de Noël", "start": "18:30", "end": "19:00"}],
    }), encoding="utf-8")
    monkeypatch.setattr(config, "MANUAL_REPRESENTATIONS_PATH", manual_path)
    manual_representations.clear_cache()

    html = build_schedule_html({
        "dates_open": ["2026-12-18"],
        "sections": {"wzobj:show1": "<span class='entity-number'>1</span>Les Vikings"},
        "events": {
            "2026-12-18": {
                "wzobj:show1": {
                    "duration": "26minutes",
                    "times": [{"start": {"hour": "11", "min": "30"}, "end": {"hour": 11, "min": 56}}],
                },
            },
        },
    })

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=html.encode("utf-8"), content_type="html", source_url=self.source_url)

    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 12, 18))

    # "partial" (pas "ok") : un avertissement signale la présence de
    # données saisies à la main — même bandeau que "ok" côté site (voir
    # PDF.statusBannerHtml), juste plus honnête dans les logs/warnings.
    assert outcome.status == config.DATE_STATUS_PARTIAL
    assert any("saisie" in w.lower() for w in outcome.warnings)
    assert outcome.representation_count == 2
    with database.connect(db_path) as conn:
        active = database.get_active_date(conn, "2026-12-18")
        reps = database.get_representations_for_date_id(conn, active["id"])
        names = sorted(
            conn.execute("SELECT name FROM spectacles WHERE id = ?", (r["spectacle_id"],)).fetchone()["name"]
            for r in reps
        )
        assert names == ["Le Mystère de Noël", "Les Vikings"]


def test_corrected_or_deleted_manual_entry_changes_the_exported_programme(db_path, monkeypatch, tmp_path):
    manual_path = tmp_path / "manual-representations.json"
    monkeypatch.setattr(config, "MANUAL_REPRESENTATIONS_PATH", manual_path)
    monkeypatch.setattr(config, "HISTORY_JSON_DIR", tmp_path / "history")
    html = build_schedule_html({
        "dates_open": ["2026-12-18"],
        "sections": {"wzobj:show1": "<span class='entity-number'>1</span>Les Vikings"},
        "events": {"2026-12-18": {"wzobj:show1": {
            "duration": "26minutes",
            "times": [{"start": {"hour": "11", "min": "30"}, "end": {"hour": 11, "min": 56}}],
        }}},
    })

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=html.encode("utf-8"), content_type="html", source_url=self.source_url)

    def exported_after(entries):
        manual_path.write_text(json.dumps({"2026-12-18": entries}), encoding="utf-8")
        manual_representations.clear_cache()
        Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 12, 18))
        with database.connect(db_path) as conn:
            exporter.export_history(conn)
        return next((tmp_path / "history").rglob("2026-12-18.json")).read_text(encoding="utf-8")

    first = exported_after([{"name": "Le Mystère de Noël", "start": "18:30", "end": "19:00"}])
    assert "18:30" in first
    corrected = exported_after([{"name": "Le Mystère de Noël", "start": "18:45", "end": "19:15"}])
    assert "18:45" in corrected and "18:30" not in corrected
    deleted = exported_after([])
    assert "18:45" not in deleted and "11:30" in deleted


def test_collect_html_source_writes_representations_from_embedded_json(db_path):
    """Intégration bout-en-bout de la source par défaut (page "programme du
    jour" -> schedule_json_parser -> base), sans passer par pdf_parser."""

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(
                content=SAMPLE_SCHEDULE_HTML.encode("utf-8"),
                content_type="html",
                source_url=self.source_url,
            )

    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 8, 26))

    assert outcome.status == config.DATE_STATUS_OK
    assert outcome.date_str == "2026-08-26"
    assert outcome.representation_count == 4
    with database.connect(db_path) as conn:
        active = database.get_active_date(conn, "2026-08-26")
        assert active is not None
        reps = database.get_representations_for_date_id(conn, active["id"])
        assert len(reps) == 4


def test_collect_records_closed_day_instead_of_error(db_path):
    """Un jour fermé (dans dates_open mais sans aucune représentation, voir
    schedule_json_parser) doit être enregistré avec le statut dédié
    DATE_STATUS_CLOSED_DAY, PAS traité comme une erreur/anomalie."""

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(
                content=SAMPLE_SCHEDULE_HTML.encode("utf-8"),
                content_type="html",
                source_url=self.source_url,
            )

    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 8, 28))

    assert outcome.status == config.DATE_STATUS_CLOSED_DAY
    assert outcome.date_str == "2026-08-28"
    assert outcome.representation_count == 0
    with database.connect(db_path) as conn:
        active = database.get_active_date(conn, "2026-08-28")
        assert active is not None
        assert active["status"] == config.DATE_STATUS_CLOSED_DAY


def test_collect_records_closed_day_when_dates_open_entirely_empty_for_today(db_path):
    """Constaté en pratique (fermeture du 07/09/2026) : le widget peut ne
    lister ABSOLUMENT aucune date ouverte plutôt que de lister le jour avec
    des événements vides. Collector.collect() doit transmettre "c'est bien
    la date du jour" à schedule_json_parser pour que ce cas soit interprété
    comme une fermeture (voir is_today)."""
    empty_html = build_schedule_html({"dates_open": [], "events": {}, "sections": {}})

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=empty_html.encode("utf-8"), content_type="html", source_url=self.source_url)

    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect()  # target_date=None -> aujourd'hui

    assert outcome.status == config.DATE_STATUS_CLOSED_DAY


def test_collect_transitions_from_partial_to_closed_day_despite_identical_zero_rep_hash(db_path):
    """Régression : "0 représentation, pas encore publié" (partial) et "0
    représentation, confirmé fermé" (closed_day) ont le MÊME hash de
    contenu (calculé sur les représentations, toujours vides dans les deux
    cas) — un changement de STATUT seul doit quand même être enregistré,
    sinon la transition partial -> closed_day ne serait jamais persistée
    une fois le parc réellement confirmé fermé."""
    not_open_yet_html = build_schedule_html({"dates_open": ["2099-01-01"], "events": {}, "sections": {}})
    confirmed_closed_html = build_schedule_html({"dates_open": [], "events": {}, "sections": {}})

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def __init__(self):
            self.calls = 0

        def fetch(self, target_date):
            self.calls += 1
            html = not_open_yet_html if self.calls == 1 else confirmed_closed_html
            return FetchResult(content=html.encode("utf-8"), content_type="html", source_url=self.source_url)

    collector = Collector(adapter=_HtmlAdapter(), db_path=db_path)

    first = collector.collect()  # aujourd'hui, pas encore publié
    assert first.status == config.DATE_STATUS_PARTIAL

    second = collector.collect()  # aujourd'hui, cette fois confirmé fermé
    assert second.status == config.DATE_STATUS_CLOSED_DAY

    with database.connect(db_path) as conn:
        active = database.get_active_date(conn, first.date_str)
        assert active["status"] == config.DATE_STATUS_CLOSED_DAY


def test_collect_backfills_the_whole_closure_range_from_the_announced_reopening_date(db_path, monkeypatch):
    """Constaté en pratique (fermeture du 07 au 09/09/2026 inclus,
    réouverture annoncée le 10) : la page affiche "Prochaine ouverture le
    ..." pendant la fermeture — on doit alors marquer fermés tous les jours
    jusqu'à cette date, pas seulement celui demandé."""
    monkeypatch.setattr(collector_module, "today_paris", lambda: date(2026, 9, 7))
    closed_html = build_schedule_html({"dates_open": [], "events": {}, "sections": {}}).replace(
        "</body>", '<div class="next"> Prochaine ouverture le Jeudi 10 Septembre 2026</div></body>'
    )

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=closed_html.encode("utf-8"), content_type="html", source_url=self.source_url)

    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 9, 7))

    assert outcome.status == config.DATE_STATUS_CLOSED_DAY
    with database.connect(db_path) as conn:
        # Le jour directement collecté ET les jours comblés doivent tous
        # exposer la même réouverture annoncée (voir next_opening_date,
        # utilisé par l'export pour afficher "prochaine ouverture le ..."
        # même quand la date fermée est connue directement, pas en repli).
        for d in ("2026-09-07", "2026-09-08", "2026-09-09"):
            row = database.get_active_date(conn, d)
            assert row is not None, f"{d} devrait avoir été rempli par le comblement"
            assert row["status"] == config.DATE_STATUS_CLOSED_DAY
            assert row["next_opening_date"] == "2026-09-10"
        # La date de réouverture elle-même n'est PAS marquée fermée (exclue,
        # c'est justement le jour où ça rouvre).
        assert database.get_active_date(conn, "2026-09-10") is None


def test_collect_backfill_never_overwrites_an_already_resolved_day(db_path, monkeypatch):
    """Si un jour dans la plage a déjà de vraies données (ok) — un
    correctif publié entre-temps, par ex. — le comblement ne doit surtout
    pas l'écraser en "fermé"."""
    monkeypatch.setattr(collector_module, "today_paris", lambda: date(2026, 9, 7))
    closed_html = build_schedule_html({"dates_open": [], "events": {}, "sections": {}}).replace(
        "</body>", '<div class="next"> Prochaine ouverture le Jeudi 10 Septembre 2026</div></body>'
    )

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=closed_html.encode("utf-8"), content_type="html", source_url=self.source_url)

    with database.connect(db_path) as conn:
        season_id = database.get_or_create_season(conn, 2026)
        database.create_date_version(
            conn, date_str="2026-09-08", season_id=season_id, source_url="https://example.test",
            source_file=None, source_hash="h", retrieved_at="2026-09-06T00:00:00",
            program_published_at=None, status=config.DATE_STATUS_OK,
        )

    Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(date(2026, 9, 7))

    with database.connect(db_path) as conn:
        assert database.get_active_date(conn, "2026-09-08")["status"] == config.DATE_STATUS_OK


def test_collect_dates_open_entirely_empty_for_a_future_date_is_not_closed(db_path):
    """La même page vide, mais demandée pour une date future explicite (pas
    "aujourd'hui") : ne doit PAS être interprétée comme une fermeture,
    seulement comme "pas encore publié" (partial)."""
    empty_html = build_schedule_html({"dates_open": [], "events": {}, "sections": {}})

    class _HtmlAdapter(SourceAdapter):
        source_url = "https://example.test/programme-du-jour"

        def fetch(self, target_date):
            return FetchResult(content=empty_html.encode("utf-8"), content_type="html", source_url=self.source_url)

    future_date = date.today() + timedelta(days=5)
    outcome = Collector(adapter=_HtmlAdapter(), db_path=db_path).collect(future_date)

    assert outcome.status == config.DATE_STATUS_PARTIAL
