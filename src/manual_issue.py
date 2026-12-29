"""Saisie d'horaires par formulaire GitHub (.github/ISSUE_TEMPLATE/horaires.yml).

Lit le corps d'une issue, le valide, met à jour
data/manual_representations.json et prépare le commentaire de réponse. Les
appels à GitHub restent dans .github/workflows/manual-schedule.yml.
"""
from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
from collections import Counter
from dataclasses import dataclass, field
from datetime import date as date_cls
from datetime import timedelta
from pathlib import Path
from typing import Callable, Optional

from src import config, normalizer, season_config
from src.models import today_paris

BLOCK_COUNT = 4
FIELD_DATE = "Date"
FIELD_MODE = "Séances déjà saisies"
FIELD_SHOW = "Spectacle {}"
FIELD_TIMES = "Horaires {}"
MODE_REPLACE = "Remplacer"
MODE_ADD = "Ajouter"

MAX_DAYS_AHEAD = 365
# La page officielle publie aujourd'hui, demain et après-demain.
COLLECT_WINDOW_DAYS = 2
# Une fin avant le début n'est un passage de minuit que si la séance reste courte.
MAX_OVERNIGHT_MINUTES = 180
# Une séance de 00h15 appartient à la fin de soirée du jour saisi.
NIGHT_END_MINUTES = 5 * 60

_NO_RESPONSE = "_No response_"
_REMOVE_WORDS = {"aucun", "aucune"}
_TIME = r"(\d{1,2})\s*(?::\s*(\d{2})|h\s*(\d{2})?)"
_TIME_RANGE = re.compile(rf"^{_TIME}(?:\s*(?:-|–|—|à)\s*{_TIME})?$", re.IGNORECASE)

DurationLookup = Callable[[str], Optional[int]]


class IssueError(ValueError):
    """Saisie refusée ; `reasons` liste tous les motifs, en français."""

    def __init__(self, reasons: list[str]):
        super().__init__(" ".join(reasons))
        self.reasons = reasons


@dataclass
class ShowRequest:
    slug: str
    name: str
    entries: list[dict] = field(default_factory=list)  # vide = supprimer les séances
    guessed: set[str] = field(default_factory=set)  # débuts dont la fin est déduite


@dataclass
class Submission:
    date: str
    replace: bool
    shows: list[ShowRequest]


def _quote(text: str) -> str:
    return "`" + re.sub(r"[`\s]+", " ", text).strip()[:80] + "`"


def parse_issue_body(body: str) -> dict[str, str]:
    """{libellé du champ: valeur} ; un champ laissé vide vaut ""."""
    fields: dict[str, str] = {}
    label = None
    lines: list[str] = []

    def flush() -> None:
        if label is not None and label not in fields:
            value = "\n".join(lines).strip()
            fields[label] = "" if value == _NO_RESPONSE else value

    for line in (body or "").splitlines():
        if line.startswith("### "):
            flush()
            label, lines = line[4:].strip(), []
        else:
            lines.append(line)
    flush()
    return fields


def parse_date(text: str, today: date_cls) -> str:
    text = text.strip()
    iso = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", text)
    french = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", text)
    if iso:
        year, month, day = map(int, iso.groups())
    elif french:
        day, month, year = map(int, french.groups())
    else:
        raise IssueError([f"Date illisible : {_quote(text)}. Écrivez `2026-12-29` ou `29/12/2026`."])
    try:
        value = date_cls(year, month, day)
    except ValueError:
        raise IssueError([f"La date {_quote(text)} n'existe pas."]) from None
    if value < today:
        raise IssueError([
            f"Le {format_date(value.isoformat())} est passé : la page officielle ne publie plus ce jour, "
            "le recollecter effacerait son programme."
        ])
    if value > today + timedelta(days=MAX_DAYS_AHEAD):
        raise IssueError([f"Le {format_date(value.isoformat())} est à plus d'un an : vérifiez l'année."])
    return value.isoformat()


def format_date(date_str: str) -> str:
    return date_cls.fromisoformat(date_str).strftime("%d/%m/%Y")


def _minutes(hhmm: str) -> int:
    hours, minutes = hhmm.split(":")
    return int(hours) * 60 + int(minutes)


def _hhmm(minutes: int) -> str:
    minutes %= 24 * 60
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _evening_order(entry: dict) -> int:
    start = _minutes(entry["start"])
    return start + 24 * 60 if start < NIGHT_END_MINUTES else start


def _clock(hours: str, minutes: Optional[str]) -> Optional[str]:
    h, m = int(hours), int(minutes or 0)
    return f"{h:02d}:{m:02d}" if h < 24 and m < 60 else None


def parse_times(text: str, name: str, usual_duration: Optional[int]) -> tuple[list[dict], set[str]]:
    """Séances d'une ligne "18:00-18:30, 19h30" et débuts dont la fin est déduite."""
    entries: list[dict] = []
    guessed: set[str] = set()
    errors: list[str] = []
    for part in filter(None, (p.strip() for p in re.split(r"[,;\n]", text))):
        match = _TIME_RANGE.match(part)
        if not match:
            errors.append(f"{name} : horaire illisible {_quote(part)}. Écrivez par exemple `18:00-18:30` ou `18h00`.")
            continue
        h1, m1, m1h, h2, m2, m2h = match.groups()
        start = _clock(h1, m1 or m1h)
        end = _clock(h2, m2 or m2h) if h2 else None
        if start is None or (h2 and end is None):
            errors.append(f"{name} : {_quote(part)} n'est pas une heure valable.")
            continue
        if end is None:
            if not usual_duration:
                errors.append(
                    f"{name} : aucune durée connue pour ce spectacle, indiquez aussi l'heure de fin de {_quote(part)}."
                )
                continue
            end = _hhmm(_minutes(start) + usual_duration)
            guessed.add(start)
        elif _minutes(end) <= _minutes(start):
            if end == start or _minutes(end) + 24 * 60 - _minutes(start) > MAX_OVERNIGHT_MINUTES:
                errors.append(f"{name} : dans {_quote(part)}, la fin doit être après le début.")
                continue
        if any(e["start"] == start for e in entries):
            errors.append(f"{name} : la séance de {start} est saisie deux fois.")
            continue
        entries.append({"name": name, "start": start, "end": end})
    if errors:
        raise IssueError(errors)
    return sorted(entries, key=_evening_order), guessed


def validate(fields: dict[str, str], today: date_cls, usual_duration: DurationLookup) -> Submission:
    """Vérifie toute la saisie et réunit tous les motifs de refus."""
    errors: list[str] = []
    date_str = ""
    try:
        date_str = parse_date(fields.get(FIELD_DATE, ""), today)
    except IssueError as exc:
        errors += exc.reasons

    mode = fields.get(FIELD_MODE, "") or MODE_REPLACE
    if mode not in (MODE_REPLACE, MODE_ADD):
        errors.append(f"Choix inconnu pour « {FIELD_MODE} » : {_quote(mode)}.")

    shows: list[ShowRequest] = []
    for number in range(1, BLOCK_COUNT + 1):
        raw_name = fields.get(FIELD_SHOW.format(number), "")
        times = fields.get(FIELD_TIMES.format(number), "")
        if not raw_name and not times:
            continue
        if not raw_name:
            errors.append(f"Bloc {number} : des horaires sans spectacle.")
            continue
        info = normalizer.resolve_spectacle(raw_name)
        if not info.known:
            errors.append(f"Bloc {number} : spectacle inconnu {_quote(raw_name)}.")
            continue
        if any(s.slug == info.slug for s in shows):
            errors.append(f"{info.name} : choisi deux fois, mettez tous ses horaires sur une seule ligne.")
            continue
        show = ShowRequest(info.slug, info.name)
        shows.append(show)
        if times.strip().lower() in _REMOVE_WORDS:
            if mode == MODE_ADD:
                errors.append(f"{info.name} : `aucune` supprime les séances, choisissez « {MODE_REPLACE} ».")
            continue
        if not times.strip(" ,;\n"):
            errors.append(f"{info.name} : aucun horaire saisi (écrivez `aucune` pour supprimer ses séances).")
            continue
        try:
            show.entries, show.guessed = parse_times(times, info.name, usual_duration(info.slug))
        except IssueError as exc:
            errors += exc.reasons

    if not shows and not errors:
        errors.append("Aucun spectacle saisi.")
    if errors:
        raise IssueError(errors)
    return Submission(date_str, mode == MODE_REPLACE, shows)


def merge(data: dict, submission: Submission) -> dict:
    """Nouveau contenu du fichier ; `data` n'est pas modifié. Une séance déjà
    enregistrée à l'identique est ignorée : relancer une saisie est sans effet."""
    day = list(data.get(submission.date, []))
    errors: list[str] = []
    for show in submission.shows:
        mine = [e for e in day if normalizer.resolve_spectacle(e["name"]).slug == show.slug]
        position = next((i for i, e in enumerate(day) if e in mine), len(day))
        others = [e for e in day if e not in mine]
        kept = [] if submission.replace else mine
        if submission.replace and not show.entries and not mine:
            errors.append(f"{show.name} : aucune séance saisie à supprimer le {format_date(submission.date)}.")
            continue
        for entry in show.entries:
            existing = next((e for e in kept if e.get("start") == entry["start"]), None)
            if existing is None:
                kept = kept + [entry]
            elif existing.get("end") != entry["end"]:
                errors.append(
                    f"{show.name} : la séance de {entry['start']} existe déjà avec une autre fin "
                    f"({existing.get('end') or 'non renseignée'}). Choisissez « {MODE_REPLACE} » pour la corriger."
                )
        kept = sorted(kept, key=lambda e: _evening_order(e) if e.get("start") else -1)
        day = others[:position] + kept + others[position:]
    if errors:
        raise IssueError(errors)

    result = {k: v for k, v in data.items() if k != submission.date}
    if day:
        result[submission.date] = day
    comment = {k: v for k, v in result.items() if k == "_comment"}
    return {**comment, **{k: result[k] for k in sorted(result) if k != "_comment"}}


def render(data: dict) -> str:
    """Mise en forme du fichier : une séance par ligne, une ligne vide entre les jours."""
    def dumps(value) -> str:
        return json.dumps(value, ensure_ascii=False)

    blocks = []
    for key, value in data.items():
        if isinstance(value, list):
            rows = ",\n".join(f"    {dumps(entry)}" for entry in value)
            blocks.append(f"  {dumps(key)}: [\n{rows}\n  ]" if value else f"  {dumps(key)}: []")
        else:
            blocks.append(f"  {dumps(key)}: {dumps(value)}")
    return "{\n" + ",\n\n".join(blocks) + "\n}\n"


def usual_duration_from(db_path: Path, data: dict) -> DurationLookup:
    """Durée la plus fréquente (minutes) d'un spectacle : base, sinon saisies manuelles."""
    def most_frequent(pairs) -> Optional[int]:
        counts = Counter((_minutes(end) - _minutes(start)) % (24 * 60) for start, end in pairs)
        counts.pop(0, None)
        return min(counts, key=lambda d: (-counts[d], d)) if counts else None

    def lookup(slug: str) -> Optional[int]:
        rows = []
        if Path(db_path).exists():
            # Lecture seule : la base ne doit pas changer dans cette étape.
            conn = sqlite3.connect(f"{Path(db_path).resolve().as_uri()}?mode=ro", uri=True)
            try:
                rows = conn.execute(
                    """
                    SELECT r.start_time, r.end_time FROM representations r
                    JOIN dates d ON d.id = r.date_id
                    JOIN spectacles s ON s.id = r.spectacle_id
                    WHERE s.slug = ? AND d.is_active = 1 AND r.is_continuous = 0
                      AND r.start_time IS NOT NULL AND r.end_time IS NOT NULL
                    """,
                    (slug,),
                ).fetchall()
            finally:
                conn.close()
        manual = [
            (e["start"], e["end"])
            for key, entries in data.items() if key != "_comment"
            for e in entries
            if e.get("start") and e.get("end") and not e.get("is_continuous")
            and normalizer.resolve_spectacle(e["name"]).slug == slug
        ]
        return most_frequent(rows) or most_frequent(manual)

    return lookup


def in_collect_window(date_str: str, today: date_cls) -> bool:
    return today.isoformat() <= date_str <= (today + timedelta(days=COLLECT_WINDOW_DAYS)).isoformat()


def _in_known_season(date_str: str) -> bool:
    ranges = (season_config.get_configured_dates(year) for year in season_config.configured_years())
    return any(start and end and start <= date_str <= end for start, end in ranges)


def error_comment(reasons: list[str]) -> str:
    items = "\n".join(f"- {reason}" for reason in reasons)
    return (
        f"**Saisie refusée, rien n'a été modifié.**\n\n{items}\n\n"
        "Modifiez le texte de ce ticket (menu « … » → *Edit*) : il sera relu automatiquement.\n"
    )


def summary_comment(submission: Submission, data: dict) -> str:
    """Séances saisies à la main ce jour-là, après mise à jour, par spectacle modifié."""
    rows = []
    for show in submission.shows:
        entries = [
            e for e in data.get(submission.date, []) if normalizer.resolve_spectacle(e["name"]).slug == show.slug
        ]
        times = ", ".join(
            f"{e.get('start') or '?'}–{e.get('end') or '?'}{' *' if e.get('start') in show.guessed else ''}"
            for e in entries
        )
        rows.append(f"| {show.name} | {times or 'séances supprimées'} |")
    lines = [
        f"**Horaires enregistrés pour le {format_date(submission.date)}**", "",
        "| Spectacle | Séances saisies |", "| --- | --- |", *rows,
    ]
    if any(show.guessed for show in submission.shows):
        lines += ["", "\\* Fin déduite de la durée habituelle du spectacle."]
    if not _in_known_season(submission.date):
        lines += ["", "Attention : cette date ne tombe dans aucune saison connue (`data/seasons.json`)."]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m src.manual_issue")
    parser.add_argument("--event", required=True, help="Fichier d'événement GitHub (GITHUB_EVENT_PATH).")
    parser.add_argument("--comment", required=True, help="Fichier où écrire le commentaire de réponse.")
    parser.add_argument("--output", required=True, help="Fichier des sorties de l'étape (GITHUB_OUTPUT).")
    args = parser.parse_args(argv)

    event = json.loads(Path(args.event).read_text(encoding="utf-8"))
    path = config.MANUAL_REPRESENTATIONS_PATH
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    today = today_paris()
    outputs = {"status": "error"}
    try:
        submission = validate(
            parse_issue_body(event["issue"].get("body") or ""), today, usual_duration_from(config.DB_PATH, data)
        )
        merged = merge(data, submission)
    except IssueError as exc:
        comment = error_comment(exc.reasons)
    else:
        if merged != data:
            path.write_text(render(merged), encoding="utf-8", newline="\n")
        comment = summary_comment(submission, merged)
        outputs = {
            "status": "ok",
            "date": submission.date,
            "collect": "true" if in_collect_window(submission.date, today) else "false",
        }
    Path(args.comment).write_text(comment, encoding="utf-8", newline="\n")
    with open(args.output, "a", encoding="utf-8") as f:
        f.writelines(f"{key}={value}\n" for key, value in outputs.items())
    print(comment)
    return 0


if __name__ == "__main__":
    sys.exit(main())
