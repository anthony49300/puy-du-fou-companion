"""Génère .github/ISSUE_TEMPLATE/horaires.yml depuis data/known_spectacles.json.

    python scripts/generate_issue_form.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from src import config, manual_issue, normalizer  # noqa: E402

FORM_PATH = ROOT / ".github" / "ISSUE_TEMPLATE" / "horaires.yml"


def _text(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def show_names() -> list[str]:
    data = json.loads(config.KNOWN_SPECTACLES_PATH.read_text(encoding="utf-8"))
    names = [info["name"] for key, info in data.items() if key != "_comment"]
    return sorted(names, key=normalizer.normalize_search_text)


def build_form() -> str:
    options = "\n".join(f"        - {_text(name)}" for name in show_names())
    lines = [
        "# Fichier généré par scripts/generate_issue_form.py : ne pas modifier à la main.",
        "name: Saisir des horaires",
        "description: Ajouter, corriger ou supprimer les séances d'un jour.",
        'title: "Horaires"',
        'labels: ["horaires"]',
        "body:",
        "  - type: input",
        "    id: date",
        "    attributes:",
        f"      label: {_text(manual_issue.FIELD_DATE)}",
        '      placeholder: "29/12/2026"',
        "    validations:",
        "      required: true",
    ]
    for number in range(1, manual_issue.BLOCK_COUNT + 1):
        required = "true" if number == 1 else "false"
        lines += [
            "  - type: dropdown",
            f"    id: show-{number}",
            "    attributes:",
            f"      label: {_text(manual_issue.FIELD_SHOW.format(number))}",
            "      options:",
            options,
            "    validations:",
            f"      required: {required}",
            "  - type: input",
            f"    id: times-{number}",
            "    attributes:",
            f"      label: {_text(manual_issue.FIELD_TIMES.format(number))}",
        ]
        if number == 1:
            lines.append(
                '      description: "Fin facultative si la durée du spectacle est connue. '
                'Écrivez « aucune » pour supprimer ses séances."'
            )
        lines += [
            '      placeholder: "18:00-18:30, 19h30"',
            "    validations:",
            f"      required: {required}",
        ]
    lines += [
        "  - type: dropdown",
        "    id: mode",
        "    attributes:",
        f"      label: {_text(manual_issue.FIELD_MODE)}",
        '      description: "Pour la même date et le même spectacle."',
        "      options:",
        f"        - {_text(manual_issue.MODE_REPLACE)}",
        f"        - {_text(manual_issue.MODE_ADD)}",
        "      default: 0",
        "    validations:",
        "      required: true",
    ]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    FORM_PATH.parent.mkdir(parents=True, exist_ok=True)
    FORM_PATH.write_text(build_form(), encoding="utf-8", newline="\n")
    print(f"Formulaire généré : {FORM_PATH.relative_to(ROOT)}")
