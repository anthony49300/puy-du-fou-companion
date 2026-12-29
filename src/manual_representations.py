"""Représentations saisies à la main (voir data/manual_representations.json)
pour les spectacles dont les horaires ne sont visibles que sur une source
que le scraper ne lit pas (ex: l'application mobile officielle, qui liste
certains spectacles éphémères absents de la page web "programme du jour").

Fusionnées par Collector.collect() avec ce qui est scrapé automatiquement
pour la même date — même principe que data/planned_closures.json : le
fichier fait autorité, pas de commande Python nécessaire pour le modifier.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Optional

from src import config

# Marque en base les séances venues de ce fichier.
SOURCE_TEXT = "(saisie manuelle, voir data/manual_representations.json)"


@lru_cache(maxsize=1)
def _load_config(path: Optional[str] = None) -> dict:
    manual_path = Path(path) if path else config.MANUAL_REPRESENTATIONS_PATH
    if not manual_path.exists():
        return {}
    with open(manual_path, encoding="utf-8") as f:
        data = json.load(f)
    data.pop("_comment", None)
    return data


def clear_cache() -> None:
    """Utile pour les tests qui modifient data/manual_representations.json à la volée."""
    _load_config.cache_clear()


def for_date(date_str: str) -> list[dict]:
    """Entrées manuelles pour `date_str` (YYYY-MM-DD) — liste de
    {"name", "start", "end", "is_continuous" (optionnel, défaut False)},
    liste vide si aucune n'est configurée pour cette date."""
    return list(_load_config().get(date_str, []))


def all_dates() -> dict[str, list[dict]]:
    """{date: [entrées]} pour toutes les dates configurées — utilisé par
    src/config_consistency.py pour vérifier le fichier dans son ensemble
    plutôt qu'une seule date à la fois."""
    return _load_config()
