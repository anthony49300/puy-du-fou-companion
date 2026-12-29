"""Indique si la mise à jour préparée (git add) mérite un commit : "true" ou
"false". Le journal des collectes (`collection_logs`) et l'heure de
vérification (`meta.json`) changent à chaque passage : seuls, ils ne comptent pas.

Usage : python scripts/data_changed.py
"""
from __future__ import annotations

import sqlite3
import subprocess
import tempfile
from pathlib import Path

DATABASE = "data/programmes.db"
IGNORED_FILES = {DATABASE, "data/json/meta.json"}
IGNORED_TABLES = {"collection_logs", "sqlite_sequence"}


def database_content(path: Path) -> dict:
    conn = sqlite3.connect(path)
    try:
        tables = conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").fetchall()
        return {
            name: (sql, sorted(map(repr, conn.execute(f'SELECT * FROM "{name}"'))))
            for name, sql in tables if name not in IGNORED_TABLES
        }
    finally:
        conn.close()


def data_changed(root: Path) -> bool:
    def git(*args: str) -> bytes:
        return subprocess.run(["git", *args], cwd=root, check=True, capture_output=True).stdout

    staged = set(git("diff", "--cached", "--name-only", "-z").decode("utf-8").split("\0")) - {""}
    if staged - IGNORED_FILES:
        return True
    if DATABASE not in staged:
        return False
    with tempfile.TemporaryDirectory() as tmp:
        previous = Path(tmp) / "previous.db"
        previous.write_bytes(git("show", f"HEAD:{DATABASE}"))
        return database_content(previous) != database_content(root / DATABASE)


if __name__ == "__main__":
    print("true" if data_changed(Path(__file__).resolve().parent.parent) else "false")
