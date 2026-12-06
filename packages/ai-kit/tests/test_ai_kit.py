from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from ai_kit.diff_struct import diff_csv, diff_json
from ai_kit.fold_log import fold_lines
from ai_kit.peek_data import peek_csv, peek_json, peek_jsonl, peek_sqlite


def test_peek_json_and_jsonl() -> None:
    data = [{"id": 1, "name": "a"}, {"id": 2, "name": None}]
    out = peek_json(json.dumps(data), max_depth=2, max_fields=10)
    assert "list[2] of obj" in out
    assert "name: str|null null=1" in out

    jl = "\n".join(json.dumps(x) for x in data)
    out_jl = peek_jsonl(jl.splitlines(), max_fields=10)
    assert "jsonl: 2 rows" in out_jl


def test_peek_csv_and_sqlite(tmp_path: Path) -> None:
    out = peek_csv("a,b\n1,x\n2,\n", ",", max_fields=10)
    assert "csv: 2 rows, 2 cols" in out

    db = tmp_path / "test.sqlite"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE items (id INTEGER, name TEXT)")
    conn.execute("INSERT INTO items VALUES (1, 'foo')")
    conn.commit()
    conn.close()
    out_db = peek_sqlite(db, max_fields=10)
    assert "items (1 rows): id:INTEGER, name:TEXT" in out_db


def test_diff_struct_json_and_csv(tmp_path: Path) -> None:
    diffs = diff_json({"a": 1, "b": [1, 2]}, {"b": [2, 1], "a": 2, "c": 3}, ignore_list_order=True)
    assert any("~ $.a: 1 -> 2" in d for d in diffs)
    assert any("+ $.c: 3" in d for d in diffs)
    assert not any("$.b" in d for d in diffs)

    f1 = tmp_path / "a.csv"
    f2 = tmp_path / "b.csv"
    f1.write_text("id,val\n1,old\n2,keep\n", encoding="utf-8")
    f2.write_text("id,val\n1,new\n2,keep\n3,add\n", encoding="utf-8")
    cdiffs = diff_csv(f1, f2, key="id")
    assert any("~ row[id=1].val:" in d for d in cdiffs)
    assert any("+ row[id=3]" in d for d in cdiffs)


def test_fold_log() -> None:
    lines = [
        "2026-12-01T10:00:01Z ERROR timeout id=123",
        "2026-12-01T10:00:02Z ERROR timeout id=456",
        "2026-12-01T10:00:03Z INFO ok",
    ]
    total, ranked = fold_lines(lines, normalize=True, match="error")
    assert total == 2
    assert len(ranked) == 1
    assert ranked[0][0] == 2
