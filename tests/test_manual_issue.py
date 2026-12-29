import json
import re
from datetime import date
from pathlib import Path

import pytest

from scripts import generate_issue_form
from src import config, database, manual_issue, normalizer
from src.manual_issue import IssueError

TODAY = date(2026, 12, 28)
ROOT = Path(__file__).resolve().parent.parent
MYSTERY = "Le Mystère de Noël"
CARILLON = "Le Noël du Carillon"


@pytest.fixture(autouse=True)
def _fresh_known_shows():
    normalizer.clear_cache()
    yield
    normalizer.clear_cache()


def _body(day="29/12/2026", mode="Remplacer", *blocks):
    """Corps tel que GitHub le produit : tous les champs, vides compris."""
    blocks = list(blocks) + [("", "")] * (manual_issue.BLOCK_COUNT - len(blocks))
    parts = [("Date", day)]
    for i, (show, times) in enumerate(blocks, 1):
        parts += [(f"Spectacle {i}", show), (f"Horaires {i}", times)]
    parts.append(("Séances déjà saisies", mode))
    return "\n\n".join(f"### {label}\n\n{value or '_No response_'}" for label, value in parts)


def _submit(body, duration=30):
    return manual_issue.validate(manual_issue.parse_issue_body(body), TODAY, lambda slug: duration)


def _reasons(body, duration=30):
    with pytest.raises(IssueError) as exc:
        _submit(body, duration)
    return exc.value.reasons


def _entry(name, start, end):
    return {"name": name, "start": start, "end": end}


def test_parse_issue_body_handles_empty_fields_and_windows_newlines():
    fields = manual_issue.parse_issue_body(_body("2026-12-29", "Ajouter", (MYSTERY, "18:00")).replace("\n", "\r\n"))
    assert fields["Date"] == "2026-12-29"
    assert fields["Spectacle 1"] == MYSTERY
    assert fields["Spectacle 2"] == fields["Horaires 4"] == ""
    assert manual_issue.parse_issue_body("") == {}


@pytest.mark.parametrize("text", ["2026-12-29", "29/12/2026", " 29/12/2026 "])
def test_date_formats(text):
    assert manual_issue.parse_date(text, TODAY) == "2026-12-29"


@pytest.mark.parametrize("text, reason", [
    ("demain", "illisible"), ("", "illisible"), ("31/02/2027", "n'existe pas"),
    ("27/12/2026", "est passé"), ("29/12/2027", "plus d'un an"),
])
def test_date_rejected(text, reason):
    with pytest.raises(IssueError, match=reason):
        manual_issue.parse_date(text, TODAY)


@pytest.mark.parametrize("text", ["18:00-18:30", "18h00-18h30", "18h - 18h30", "18:00 – 18:30", "18H à 18H30", "18h", "18:00", "18h00,"])
def test_time_formats(text):
    entries, _ = manual_issue.parse_times(text, MYSTERY, 30)
    assert entries == [_entry(MYSTERY, "18:00", "18:30")]


def test_missing_end_uses_the_usual_duration_and_is_flagged():
    entries, guessed = manual_issue.parse_times("23h45, 18:00-18:20", MYSTERY, 30)
    assert entries == [_entry(MYSTERY, "18:00", "18:20"), _entry(MYSTERY, "23:45", "00:15")]
    assert guessed == {"23:45"}


def test_missing_end_without_known_duration_is_rejected():
    reasons = _reasons(_body("29/12/2026", "Remplacer", (MYSTERY, "18:00")), duration=None)
    assert len(reasons) == 1 and "aucune durée connue" in reasons[0]


def test_midnight_crossing_is_allowed_but_not_an_inverted_range():
    entries, _ = manual_issue.parse_times("23:30-00:10", MYSTERY, None)
    assert entries == [_entry(MYSTERY, "23:30", "00:10")]
    for text in ("18:30-18:00", "18:00-18:00"):
        with pytest.raises(IssueError, match="la fin doit être après le début"):
            manual_issue.parse_times(text, MYSTERY, 30)


def test_every_reason_is_reported_at_once():
    reasons = " ".join(_reasons(_body(
        "31/02/2027", "Remplacer", (MYSTERY, "25:00, 18:00, 18h, bientôt"), ("Inconnu", "18:00"), ("", "19:00"),
        (CARILLON, ""),
    )))
    for expected in ("n'existe pas", "heure valable", "saisie deux fois", "illisible", "inconnu", "sans spectacle", "aucun horaire"):
        assert expected in reasons


def test_same_show_twice_and_empty_form_are_rejected():
    assert "deux fois" in _reasons(_body("29/12/2026", "Remplacer", (MYSTERY, "18:00"), (MYSTERY, "19:00")))[0]
    assert _reasons(_body("29/12/2026", "Remplacer")) == ["Aucun spectacle saisi."]


DATA = {
    "_comment": "Aide",
    "2026-12-29": [
        _entry(MYSTERY, "18:00", "18:30"), _entry(MYSTERY, "21:00", "21:30"), _entry(CARILLON, "10:15", "10:30"),
    ],
    "2026-12-31": [_entry(CARILLON, "11:15", "11:30")],
}


def test_replace_only_touches_the_chosen_show_and_day():
    merged = manual_issue.merge(DATA, _submit(_body("29/12/2026", "Remplacer", (MYSTERY, "18:15-18:45"))))
    assert merged["2026-12-29"] == [_entry(MYSTERY, "18:15", "18:45"), _entry(CARILLON, "10:15", "10:30")]
    assert merged["2026-12-31"] == DATA["2026-12-31"]
    assert len(DATA["2026-12-29"]) == 3


def test_add_keeps_existing_entries_and_can_be_replayed():
    submission = _submit(_body("29/12/2026", "Ajouter", (MYSTERY, "19:30-20:00")))
    merged = manual_issue.merge(DATA, submission)
    assert [e["start"] for e in merged["2026-12-29"]] == ["18:00", "19:30", "21:00", "10:15"]
    assert manual_issue.merge(merged, submission) == merged


def test_add_rejects_the_same_start_with_another_end():
    with pytest.raises(IssueError, match="existe déjà avec une autre fin"):
        manual_issue.merge(DATA, _submit(_body("29/12/2026", "Ajouter", (MYSTERY, "18:00-18:40"))))


def test_remove_a_show_then_the_whole_day():
    merged = manual_issue.merge(DATA, _submit(_body("29/12/2026", "Remplacer", (MYSTERY, "aucune"))))
    assert [e["name"] for e in merged["2026-12-29"]] == [CARILLON]
    merged = manual_issue.merge(merged, _submit(_body("29/12/2026", "Remplacer", (CARILLON, "Aucune"))))
    assert "2026-12-29" not in merged
    with pytest.raises(IssueError, match="aucune séance saisie à supprimer"):
        manual_issue.merge(merged, _submit(_body("29/12/2026", "Remplacer", (CARILLON, "aucune"))))
    assert "supprime" in _reasons(_body("29/12/2026", "Ajouter", (MYSTERY, "aucune")))[0]


def test_new_day_is_inserted_in_order():
    merged = manual_issue.merge(DATA, _submit(_body("30/12/2026", "Remplacer", (MYSTERY, "18:00"))))
    assert list(merged) == ["_comment", "2026-12-29", "2026-12-30", "2026-12-31"]


def test_render_keeps_the_file_layout():
    assert manual_issue.render({"_comment": "Aide", "2026-12-29": DATA["2026-12-29"][:2]}) == (
        '{\n  "_comment": "Aide",\n\n  "2026-12-29": [\n'
        '    {"name": "Le Mystère de Noël", "start": "18:00", "end": "18:30"},\n'
        '    {"name": "Le Mystère de Noël", "start": "21:00", "end": "21:30"}\n  ]\n}\n'
    )
    real = json.loads(config.MANUAL_REPRESENTATIONS_PATH.read_text(encoding="utf-8"))
    assert json.loads(manual_issue.render(real)) == real


def test_usual_duration_prefers_the_database_then_manual_entries(tmp_path):
    db = tmp_path / "test.db"
    lookup = manual_issue.usual_duration_from(db, DATA)
    assert lookup("le-mystere-de-noel") == 30
    assert lookup("les-vikings") is None
    with database.connect(db) as conn:
        season_id = database.get_or_create_season(conn, 2026)
        date_id, _ = database.create_date_version(
            conn, date_str="2026-12-20", season_id=season_id, source_url="x", source_file=None, source_hash=None,
            content_hash=None, retrieved_at="2026-12-20T08:00:00", program_published_at=None,
            status=config.DATE_STATUS_OK, warnings=[],
        )
        show = database.get_or_create_spectacle(conn, name=MYSTERY, slug="le-mystere-de-noel", category="spectacle")
        for start, end in (("18:00", "18:25"), ("19:00", "19:25"), ("20:00", "20:40"), ("21:00", None)):
            database.insert_representation(
                conn, date_id=date_id, spectacle_id=show, start_time=start, end_time=end,
                is_continuous=False, status=config.REPR_STATUS_SCHEDULED, source_text="",
            )
    assert lookup("le-mystere-de-noel") == 25


def _run_main(tmp_path, monkeypatch, body):
    path = tmp_path / "manual.json"
    if not path.exists():
        path.write_text(manual_issue.render(DATA), encoding="utf-8")
    monkeypatch.setattr(config, "MANUAL_REPRESENTATIONS_PATH", path)
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "absent.db")
    monkeypatch.setattr(manual_issue, "today_paris", lambda: TODAY)
    event, comment, output = tmp_path / "event.json", tmp_path / "comment.md", tmp_path / "output"
    event.write_text(json.dumps({"issue": {"body": body}}), encoding="utf-8")
    output.write_text("", encoding="utf-8")
    assert manual_issue.main(["--event", str(event), "--comment", str(comment), "--output", str(output)]) == 0
    outputs = dict(line.split("=", 1) for line in output.read_text(encoding="utf-8").splitlines())
    return outputs, comment.read_text(encoding="utf-8"), path.read_text(encoding="utf-8")


def test_main_records_a_valid_entry(tmp_path, monkeypatch):
    outputs, comment, content = _run_main(
        tmp_path, monkeypatch, _body("30/12/2026", "Remplacer", (MYSTERY, "18:00, 19:30-20:00")))
    assert outputs == {"status": "ok", "date": "2026-12-30", "collect": "true"}
    assert "| Le Mystère de Noël | 18:00–18:30 *, 19:30–20:00 |" in comment
    assert len(json.loads(content)["2026-12-30"]) == 2


def test_main_does_not_collect_beyond_the_official_window(tmp_path, monkeypatch):
    outputs, _, _ = _run_main(tmp_path, monkeypatch, _body("31/12/2026", "Ajouter", (MYSTERY, "18:00")))
    assert outputs["collect"] == "false"


def test_main_changes_nothing_on_error(tmp_path, monkeypatch):
    outputs, comment, content = _run_main(
        tmp_path, monkeypatch, _body("30/12/2026", "Remplacer", (MYSTERY, "18:00\nstatus=ok`$(id)")))
    assert outputs == {"status": "error"}
    assert "rien n'a été modifié" in comment
    assert content == manual_issue.render(DATA)


def test_form_lists_every_known_show():
    # En cas d'échec : python scripts/generate_issue_form.py
    assert generate_issue_form.FORM_PATH.read_text(encoding="utf-8") == generate_issue_form.build_form()


def test_workflow_never_puts_issue_text_in_a_command():
    workflow = (ROOT / ".github" / "workflows" / "manual-schedule.yml").read_text(encoding="utf-8")
    used = set(re.findall(r"github\.event\.issue\.([\w.*]+)", workflow))
    assert used == {"labels.*.name", "author_association", "state", "number"}
    for script in re.findall(r"run: (?:\|\n((?: {10}.*\n|\n)+)|(.*))", workflow):
        assert "${{" not in "".join(script)
