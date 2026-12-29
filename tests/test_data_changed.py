import importlib.util
import sqlite3
import subprocess
from pathlib import Path

import pytest

_spec = importlib.util.spec_from_file_location(
    "data_changed", Path(__file__).resolve().parent.parent / "scripts" / "data_changed.py"
)
data_changed = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(data_changed)


@pytest.fixture
def repo(tmp_path):
    (tmp_path / "data" / "json").mkdir(parents=True)
    sql(tmp_path, "CREATE TABLE dates (id INTEGER, status TEXT)",
        "CREATE TABLE collection_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT)",
        "INSERT INTO dates VALUES (1, 'partial')")
    (tmp_path / "data/json/meta.json").write_text("1")
    (tmp_path / "data/json/today.json").write_text("1")
    git(tmp_path, "init", "-q")
    git(tmp_path, "add", ".")
    git(tmp_path, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "init")
    return tmp_path


def git(root, *args):
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


def sql(root, *statements):
    conn = sqlite3.connect(root / "data/programmes.db")
    for statement in statements:
        conn.execute(statement)
    conn.commit()
    conn.close()


def changed(root):
    git(root, "add", ".")
    return data_changed.data_changed(root)


def test_nothing_staged(repo):
    assert changed(repo) is False


def test_log_and_check_time_alone_do_not_count(repo):
    sql(repo, "INSERT INTO collection_logs (message) VALUES ('inchangé')")
    (repo / "data/json/meta.json").write_text("2")
    assert changed(repo) is False


def test_exported_file_counts(repo):
    (repo / "data/json/today.json").write_text("2")
    assert changed(repo) is True


def test_database_content_counts_even_without_export(repo):
    sql(repo, "UPDATE dates SET status = 'ok'")
    assert changed(repo) is True
