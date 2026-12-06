"""Unit and smoke tests for bin/ helper scripts."""

from __future__ import annotations

import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
BIN_DIR = REPO_ROOT / "bin"


def run_bin(name: str, *args: str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(BIN_DIR / name), *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )


def test_md_toc_extracts_headings_and_skips_fences(tmp_path: Path) -> None:
    md = tmp_path / "doc.md"
    md.write_text(
        "# Title\n\nIntro\n\n```md\n# Not a heading\n```\n\n## Section A\nBody\n## Section B\n",
        encoding="utf-8",
    )
    res = run_bin("md-toc", str(md))
    assert res.returncode == 0
    assert "FILE\tdoc.md\tlines=11\theadings=3" in res.stdout
    assert "L1-L11\t# Title" in res.stdout
    assert "L9-L10\t  ## Section A" in res.stdout
    assert "L11-L11\t  ## Section B" in res.stdout
    assert "Not a heading" not in res.stdout


def test_sql_peek_sqlite_csv_and_env(tmp_path: Path) -> None:
    db = tmp_path / "sample.sqlite3"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE items (id INTEGER, name TEXT)")
    con.execute("INSERT INTO items VALUES (1, 'a'), (2, 'b')")
    con.commit()
    con.close()

    csv_file = tmp_path / "data.csv"
    csv_file.write_text("col1,col2\nval1,val2\n", encoding="utf-8")

    env_file = tmp_path / ".env"
    env_file.write_text("API_KEY=supersecret\nEMPTY_VAR=\n# comment\n", encoding="utf-8")

    res = run_bin("sql-peek", str(db), str(csv_file), str(env_file))
    assert res.returncode == 0
    assert "SQLITE\tsample.sqlite3\ttables=1" in res.stdout
    assert "items\trows=2" in res.stdout
    assert "CSV\tdata.csv\trows=1\tcols=2" in res.stdout
    assert "ENV\t.env\tkeys=2" in res.stdout
    assert "API_KEY=SET" in res.stdout
    assert "EMPTY_VAR=EMPTY" in res.stdout
    assert "supersecret" not in res.stdout


def test_mv_ref_rewrites_relative_links(tmp_path: Path) -> None:
    (tmp_path / ".git").mkdir()
    docs = tmp_path / "docs"
    docs.mkdir()
    target = tmp_path / "guide.md"
    target.write_text("# Guide\n", encoding="utf-8")
    index = tmp_path / "README.md"
    index.write_text("See [guide](guide.md#intro).\n", encoding="utf-8")

    res = run_bin("mv-ref", str(target), str(docs / "guide.md"), cwd=tmp_path)
    assert res.returncode == 0
    assert not target.exists()
    assert (docs / "guide.md").is_file()
    assert "[guide](docs/guide.md#intro)" in index.read_text(encoding="utf-8")


@pytest.mark.parametrize("tool", ["md-toc", "mv-ref", "sql-peek", "openapi-peek", "pdf-toc", "xlsx-peek"])
def test_bin_help_smoke(tool: str) -> None:
    res = run_bin(tool, "--help")
    assert res.returncode == 0
    assert "usage:" in res.stdout.lower()
