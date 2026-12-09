"""Creux planifiés à l'intérieur d'une saison, éditables directement dans
`data/planned_closures.json` — même principe que `src/season_config.py`
pour `data/seasons.json` : le fichier fait autorité, pas de commande
Python nécessaire pour le modifier.

Utilisé par `Collector.collect()` pour distinguer une vraie privatisation
(représentations trouvées alors que le parc n'est normalement pas ouvert au
public à cette période) d'un jour ouvert normal.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Optional

from src import config


@lru_cache(maxsize=1)
def _load_config(path: Optional[str] = None) -> dict:
    closures_path = Path(path) if path else config.PLANNED_CLOSURES_PATH
    if not closures_path.exists():
        return {}
    with open(closures_path, encoding="utf-8") as f:
        data = json.load(f)
    data.pop("_comment", None)
    return data


def clear_cache() -> None:
    """Utile pour les tests qui modifient data/planned_closures.json à la volée."""
    _load_config.cache_clear()


def is_in_planned_gap(date_str: str) -> bool:
    """True si `date_str` (YYYY-MM-DD) tombe dans un creux planifié d'une
    saison, quelle que soit l'année clé dans data/planned_closures.json
    (une plage peut chevaucher le nouvel an, comme pour data/seasons.json)."""
    for ranges in _load_config().values():
        for r in ranges:
            if r["from"] <= date_str <= r["to"]:
                return True
    return False


def all_gaps() -> dict[str, list[tuple[str, str]]]:
    """{année (clé du fichier): [(from, to), ...]} pour toutes les plages
    configurées — utilisé par src/config_consistency.py pour vérifier le
    fichier dans son ensemble plutôt qu'une seule date à la fois."""
    return {
        year: [(r["from"], r["to"]) for r in ranges]
        for year, ranges in _load_config().items()
    }


@lru_cache(maxsize=1)
def _load_known_private_events(path: Optional[str] = None) -> frozenset:
    events_path = Path(path) if path else config.KNOWN_PRIVATE_EVENTS_PATH
    if not events_path.exists():
        return frozenset()
    with open(events_path, encoding="utf-8") as f:
        data = json.load(f)
    return frozenset(data.get("dates") or [])


def clear_known_private_events_cache() -> None:
    """Utile pour les tests qui modifient data/known_private_events.json à la volée."""
    _load_known_private_events.cache_clear()


def all_known_private_events() -> frozenset:
    """Toutes les dates confirmées manuellement — utilisé par
    src/config_consistency.py pour valider le fichier dans son ensemble."""
    return _load_known_private_events()


def is_known_private_event(date_str: str) -> bool:
    """True si `date_str` (YYYY-MM-DD) a été confirmée manuellement comme une
    privatisation dans data/known_private_events.json — le seul cas où la
    source ne donne AUCUN signal exploitable (page fermée, 0 représentation,
    indiscernable d'un creux planifié normal, voir is_in_planned_gap
    ci-dessus qui lui ne se déclenche QUE si de vraies données apparaissent).
    Utilisé par src/collector.py en priorité sur le reste de la décision de
    statut."""
    return date_str in _load_known_private_events()
