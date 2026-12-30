"""Configuration centrale du projet.

Toutes les valeurs "en dur" ailleurs dans le code (catégories, chemins,
URL source, statuts...) doivent être définies ici et importées, afin de
garder un point unique de configuration.
"""
from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urljoin

# ---------------------------------------------------------------------------
# Chemins
# ---------------------------------------------------------------------------

# Racine du dépôt (deux niveaux au-dessus de ce fichier: src/config.py -> src -> racine)
BASE_DIR = Path(__file__).resolve().parent.parent

DATA_DIR = BASE_DIR / "data"
JSON_DIR = DATA_DIR / "json"
HISTORY_JSON_DIR = JSON_DIR / "history"
RAW_DIR = DATA_DIR / "raw"

# La base SQLite peut être surchargée via la variable d'environnement
# PDF_PROGRAMMES_DB (utile pour les tests, qui utilisent une base temporaire).
DB_PATH = Path(os.environ.get("PDF_PROGRAMMES_DB", str(DATA_DIR / "programmes.db")))

KNOWN_SPECTACLES_PATH = DATA_DIR / "known_spectacles.json"

# Dates d'ouverture/fermeture de chaque saison, éditables directement sans
# passer par une commande Python (voir src/season_config.py, même principe
# que KNOWN_SPECTACLES_PATH ci-dessus pour les spectacles).
SEASONS_CONFIG_PATH = DATA_DIR / "seasons.json"

# Creux planifiés à l'intérieur d'une saison (ex: entre la saison principale
# et Noël) où une collecte avec de vraies représentations signale une
# privatisation plutôt qu'un jour ouvert normal (voir src/planned_closures.py).
PLANNED_CLOSURES_PATH = DATA_DIR / "planned_closures.json"

# Dates confirmées manuellement comme une privatisation alors que la
# source ne montre qu'une fermeture générique (aucune représentation
# publiée) : ce cas est indiscernable d'un creux planifié normal par la
# seule analyse de la source (voir src/planned_closures.py,
# is_known_private_event). Éditable directement ici, même principe que
# PLANNED_CLOSURES_PATH ci-dessus.
KNOWN_PRIVATE_EVENTS_PATH = DATA_DIR / "known_private_events.json"

# Représentations saisies à la main (horaires vus sur une source que le
# scraper ne lit pas — ex: l'application mobile, qui liste
# certains spectacles éphémères absents de la page web "programme du jour").
# Fusionnées par Collector.collect() avec ce qui est scrapé automatiquement
# pour la même date. Voir src/collector.py, _load_manual_representations.
MANUAL_REPRESENTATIONS_PATH = DATA_DIR / "manual_representations.json"

# Calendrier scolaire (zone B) + jours fériés, éditable à la main comme les
# fichiers ci-dessus — sert à classifier un jour (semaine/week-end/vacances)
# pour la distribution horaire par créneau et le programme probable (voir
# src/exporter.py:export_schedule_index, site/js/schedule-stats.js).
CALENDAR_CONFIG_PATH = DATA_DIR / "calendar.json"

# Fichiers JSON générés pour le frontend
TODAY_JSON = JSON_DIR / "today.json"
SPECTACLES_JSON = JSON_DIR / "spectacles.json"
DATES_JSON = JSON_DIR / "dates.json"
STATS_JSON = JSON_DIR / "stats.json"
CALENDAR_JSON = JSON_DIR / "calendar.json"
META_JSON = JSON_DIR / "meta.json"
SEASONS_JSON = JSON_DIR / "seasons.json"
# Index compact de tous les horaires habituels (toutes saisons), utilisé
# pour construire un "programme probable" sans devoir interroger chaque
# spectacle séparément (voir src/exporter.py:export_schedule_index). Chemin
# "courant" (sans sélecteur d'année) : copie de l'index de la saison en
# cours, voir export_current_schedule_index — resterait trompeur à
# agréger "toutes saisons confondues" comme les autres exports globaux
# (mélanger les horaires d'anciennes saisons n'aiderait pas une prédiction).
SCHEDULE_INDEX_JSON = JSON_DIR / "schedule-index.json"
# Historique journalier détaillé par spectacle, un petit fichier par slug —
# séparé de SPECTACLES_JSON pour ne pas alourdir la liste principale avec
# des centaines de points par spectacle (voir src/exporter.py:export_spectacles).
SPECTACLE_HISTORY_DIR = JSON_DIR / "spectacle-history"

for _d in (DATA_DIR, JSON_DIR, HISTORY_JSON_DIR, RAW_DIR):
    _d.mkdir(parents=True, exist_ok=True)

# ---------------------------------------------------------------------------
# Source
# ---------------------------------------------------------------------------

# Adresse de la page "programme du jour", fournie par l'environnement (secret
# COLLECTOR_SOURCE_URL) : jamais écrite dans le dépôt, la base ou les exports.
# La page embarque les données du calendrier (clé `timelineSchedule`, voir
# src/schedule_json_parser.py) et couvre toujours aujourd'hui + demain +
# après-demain : une seule requête par collecte.
SCHEDULE_PAGE_URL = os.environ.get("COLLECTOR_SOURCE_URL", "").strip()

# --- Ancienne source (PDF), conservée pour référence/repli mais plus ---
# --- utilisée par défaut (voir SchedulePageAdapter dans -------
# --- collector.py, adapter par défaut de Collector). --------------------

# Téléchargement du programme du jour et du lendemain, adresses déduites de la
# précédente. La réponse est soit le PDF, soit une page contenant un lien vers
# lui : PdfAdapter gère les deux cas.
SOURCE_URL = urljoin(SCHEDULE_PAGE_URL, "program-day/download-today") if SCHEDULE_PAGE_URL else ""
SOURCE_URL_TOMORROW = urljoin(SCHEDULE_PAGE_URL, "program-day/download-tomorrow") if SCHEDULE_PAGE_URL else ""

HTTP_TIMEOUT_SECONDS = 30
HTTP_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

# En-têtes additionnels envoyés avec chaque requête vers la source.
HTTP_EXTRA_HEADERS = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
    "Referer": SCHEDULE_PAGE_URL.rpartition("/")[0],
}

# Proxy (optionnel), au format "http://user:pass@host:port" : toujours fourni
# par l'environnement (secret COLLECTOR_PROXY_URL), jamais dans le dépôt.
HTTP_PROXY_URL = os.environ.get("COLLECTOR_PROXY_URL") or None

# Nombre de tentatives en cas d'erreur transitoire (403/429/5xx, timeout...)
# avant d'abandonner la collecte, avec un backoff exponentiel entre chaque
# essai. Certains blocages anti-bot sont ponctuels (limite de débit, run
# de vérification) et se résorbent après un court délai.
HTTP_MAX_ATTEMPTS = 3
HTTP_RETRY_BACKOFF_SECONDS = 5

# ---------------------------------------------------------------------------
# Catégories de spectacles
# ---------------------------------------------------------------------------
# Clé technique -> libellé d'affichage français. C'est la SEULE liste
# faisant autorité : le reste du code (normalizer, exporter, frontend)
# doit s'y référer plutôt que de coder des catégories en dur.
#
# Ces 3 catégories (+ "autre" en repli) sont celles de la source.
CATEGORIES: dict[str, str] = {
    "spectacle": "Spectacle",
    "spectacle_nocturne": "Spectacle nocturne",
    "spectacle_immersif": "Spectacle immersif",
    "autre": "Autre",
}

DEFAULT_CATEGORY = "autre"

# Une représentation est considérée "nocturne" (pour les statistiques et le
# badge NOCTURNE) si elle appartient à la catégorie spectacle_nocturne OU si
# son heure de début est postérieure ou égale à ce seuil.
NOCTURNAL_HOUR_THRESHOLD = 21  # 21h00

# ---------------------------------------------------------------------------
# Statuts
# ---------------------------------------------------------------------------

# Statut d'une collecte / d'une version de programme journalier (table `dates`)
DATE_STATUS_OK = "ok"
DATE_STATUS_ERROR = "error"
DATE_STATUS_STALE = "stale"  # collecte en erreur, anciennes données conservées
DATE_STATUS_PARTIAL = "partial"  # analysé mais avec des avertissements
# Hors saison (date en dehors de [start_date, end_date] d'une saison dont
# les dates sont connues) : aucune ligne `dates` n'est créée pour ce statut
# (voir Collector.collect), il n'apparaît que côté export (today.json) pour
# distinguer "le parc est fermé" d'une vraie erreur de collecte.
DATE_STATUS_OUT_OF_SEASON = "out_of_season"
# Fermeture ponctuelle EN saison (ex: événement privé, jour de maintenance) :
# contrairement à DATE_STATUS_OUT_OF_SEASON (déduit d'une plage de dates
# configurée dans data/seasons.json), celui-ci est constaté directement
# dans les données de la source pour CETTE date précise (voir
# schedule_json_parser.ParseResult.park_closed) — une ligne `dates` est
# bien créée, avec 0 représentation, pour garder une trace du fait "on a
# vérifié, le parc était fermé" plutôt que de laisser la date inconnue.
DATE_STATUS_CLOSED_DAY = "closed_day"
# De vraies représentations constatées un jour qui tombe dans un creux
# planifié de la saison (voir data/planned_closures.json) : le parc n'est
# normalement pas ouvert au public à cette période (ex: entre la fin de la
# saison principale et le début de Noël), mais la source publie un vrai
# programme — signe d'une privatisation (événement d'entreprise...) plutôt
# que d'une réouverture publique. Conservé et visible (voir l'export), mais
# exclu des statistiques par spectacle comme DATE_STATUS_CLOSED_DAY/
# DATE_STATUS_OUT_OF_SEASON (voir src/statistics.py) : ce n'est pas une
# journée "normale" pour la fréquence de programmation d'un spectacle.
DATE_STATUS_PRIVATE_EVENT = "private_event"

DATE_STATUSES = (
    DATE_STATUS_OK,
    DATE_STATUS_ERROR,
    DATE_STATUS_STALE,
    DATE_STATUS_PARTIAL,
    DATE_STATUS_OUT_OF_SEASON,
    DATE_STATUS_CLOSED_DAY,
    DATE_STATUS_PRIVATE_EVENT,
)

# Statut d'une représentation individuelle (table `representations`)
# Pas de statut "annulé" : en pratique, le Puy du Fou supprime quasiment
# jamais un spectacle une fois le programme publié — ça n'arrivera presque
# jamais, ce n'est pas la peine de maintenir cette détection partout.
REPR_STATUS_SCHEDULED = "scheduled"
REPR_STATUS_COMPLET = "complet"
REPR_STATUS_EXCEPTIONNEL = "exceptionnel"
REPR_STATUS_UNKNOWN = "unknown"

REPR_STATUSES = (
    REPR_STATUS_SCHEDULED,
    REPR_STATUS_COMPLET,
    REPR_STATUS_EXCEPTIONNEL,
    REPR_STATUS_UNKNOWN,
)

# Statut de la table collection_logs
LOG_STATUS_RUNNING = "running"
LOG_STATUS_SUCCESS = "success"
LOG_STATUS_ERROR = "error"
LOG_STATUS_NO_CHANGE = "no_change"
LOG_STATUS_OUT_OF_SEASON = "out_of_season"  # collecte volontairement sautée (parc fermé)

# ---------------------------------------------------------------------------
# Divers
# ---------------------------------------------------------------------------

# Durée par défaut (minutes) utilisée pour la détection de conflits horaires
# quand une représentation n'a pas d'heure de fin explicite dans le
# programme officiel (jamais utilisée pour afficher un horaire : uniquement
# pour les calculs de superposition / plan optimal de visite).
DEFAULT_SHOW_DURATION_MINUTES = 25

TIMEZONE_NAME = "Europe/Paris"
