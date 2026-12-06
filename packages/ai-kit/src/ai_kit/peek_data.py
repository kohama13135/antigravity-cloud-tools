"""peek-data: Compact schema, counts, and 1-sample preview for JSON/JSONL/CSV/SQLite."""
from __future__ import annotations

import argparse
import csv
import io
import json
import sqlite3
import sys
from collections import Counter
from pathlib import Path
from typing import Any


def _trunc(val: Any, width: int = 40) -> str:
    s = json.dumps(val, ensure_ascii=False) if isinstance(val, (dict, list)) else str(val)
    s = s.replace("\r", " ").replace("\n", "\\n")
    return s if len(s) <= width else s[: width - 3] + "..."


def _type_name(val: Any) -> str:
    if val is None:
        return "null"
    if isinstance(val, bool):
        return "bool"
    if isinstance(val, int):
        return "int"
    if isinstance(val, float):
        return "float"
    if isinstance(val, str):
        return "str"
    if isinstance(val, list):
        return "list"
    if isinstance(val, dict):
        return "obj"
    return type(val).__name__


def _summarize_records(records: list[dict[str, Any]], max_fields: int) -> list[str]:
    total = len(records)
    if total == 0:
        return ["(0 records)"]
    types: dict[str, Counter[str]] = {}
    nulls: Counter[str] = Counter()
    samples: dict[str, Any] = {}
    for rec in records:
        if not isinstance(rec, dict):
            continue
        for k, v in rec.items():
            types.setdefault(k, Counter())[_type_name(v)] += 1
            if v is None or v == "":
                nulls[k] += 1
            elif k not in samples:
                samples[k] = v
    lines = [f"fields ({len(types)}):"]
    for i, (k, tc) in enumerate(types.items()):
        if i >= max_fields:
            lines.append(f"  ... +{len(types) - max_fields} more fields")
            break
        t_str = "|".join(t for t, _ in tc.most_common(3))
        n_str = f" null={nulls[k]}" if nulls[k] else ""
        s_str = f" ex={_trunc(samples[k])}" if k in samples else ""
        lines.append(f"  {k}: {t_str}{n_str}{s_str}")
    return lines


def _summarize_json_value(val: Any, depth: int, max_depth: int, max_fields: int) -> list[str]:
    if isinstance(val, list):
        if not val:
            return ["list[0]"]
        if all(isinstance(x, dict) for x in val[:20]):
            return [f"list[{len(val)}] of obj"] + _summarize_records(val[:500], max_fields)
        t_counts = Counter(_type_name(x) for x in val[:200])
        t_str = "|".join(f"{t}:{c}" for t, c in t_counts.most_common(4))
        return [f"list[{len(val)}] ({t_str}) ex={_trunc(val[0])}"]
    if isinstance(val, dict):
        lines = [f"obj[{len(val)}]:"]
        for i, (k, v) in enumerate(val.items()):
            if i >= max_fields:
                lines.append(f"  ... +{len(val) - max_fields} more keys")
                break
            if isinstance(v, (dict, list)) and depth < max_depth:
                sub = _summarize_json_value(v, depth + 1, max_depth, max_fields)
                lines.append(f"  {k}: {sub[0]}")
                for s in sub[1:6]:
                    lines.append(f"    {s}")
                if len(sub) > 6:
                    lines.append(f"    ... +{len(sub) - 6} lines")
            else:
                lines.append(f"  {k}: {_type_name(v)} ex={_trunc(v)}")
        return lines
    return [f"{_type_name(val)}: {_trunc(val, 80)}"]


def peek_json(text: str, max_depth: int, max_fields: int) -> str:
    data = json.loads(text)
    return "\n".join(_summarize_json_value(data, 0, max_depth, max_fields))


def peek_jsonl(lines: list[str], max_fields: int) -> str:
    objs: list[dict[str, Any]] = []
    other = 0
    total = 0
    for line in lines:
        s = line.strip()
        if not s:
            continue
        total += 1
        if len(objs) + other < 500:
            v = json.loads(s)
            if isinstance(v, dict):
                objs.append(v)
            else:
                other += 1
    head = f"jsonl: {total} rows" + (f" (sampled {len(objs)})" if total > 500 else "")
    if objs:
        return "\n".join([head] + _summarize_records(objs, max_fields))
    return f"{head} (non-object rows: {other})"


def peek_csv(text: str, delimiter: str, max_fields: int) -> str:
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    rows: list[dict[str, Any]] = []
    total = 0
    for row in reader:
        total += 1
        if len(rows) < 500:
            rows.append(row)
    head = f"csv: {total} rows, {len(reader.fieldnames or [])} cols"
    return "\n".join([head] + _summarize_records(rows, max_fields))


def peek_sqlite(path: Path, max_fields: int) -> str:
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        cur = conn.cursor()
        tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        out = [f"sqlite: {len(tables)} tables"]
        for tbl in tables[:20]:
            cnt = cur.execute(f'SELECT COUNT(*) FROM "{tbl}"').fetchone()[0]
            cols = [f"{r[1]}:{r[2] or 'ANY'}" for r in cur.execute(f'PRAGMA table_info("{tbl}")')]
            col_str = ", ".join(cols[:max_fields])
            if len(cols) > max_fields:
                col_str += f", ... +{len(cols) - max_fields}"
            out.append(f"  {tbl} ({cnt} rows): {col_str}")
        if len(tables) > 20:
            out.append(f"  ... +{len(tables) - 20} more tables")
        return "\n".join(out)
    finally:
        conn.close()


def _detect_format(path: Path | None, fmt: str | None, text: str) -> str:
    if fmt:
        return fmt
    if path is not None:
        ext = path.suffix.lower()
        if ext == ".json":
            return "json"
        if ext in (".jsonl", ".ndjson"):
            return "jsonl"
        if ext == ".csv":
            return "csv"
        if ext == ".tsv":
            return "tsv"
        if ext in (".db", ".sqlite", ".sqlite3"):
            return "sqlite"
    stripped = text.lstrip()
    if stripped.startswith(("{", "[")):
        try:
            json.loads(stripped)
            return "json"
        except json.JSONDecodeError:
            return "jsonl"
    return "csv"


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        prog="peek-data",
        description="Compact schema, counts, and 1-sample preview for JSON/JSONL/CSV/SQLite.",
    )
    p.add_argument("file", nargs="?", help="Input file path (reads stdin if omitted)")
    p.add_argument("-f", "--format", choices=["json", "jsonl", "csv", "tsv", "sqlite"])
    p.add_argument("--max-fields", type=int, default=30, help="Max fields to display (default: 30)")
    p.add_argument("--max-depth", type=int, default=2, help="Max JSON nesting depth (default: 2)")
    args = p.parse_args(argv)

    try:
        path = Path(args.file) if args.file else None
        if path and (args.format == "sqlite" or path.suffix.lower() in (".db", ".sqlite", ".sqlite3")):
            print(peek_sqlite(path, args.max_fields))
            return 0
        text = path.read_text(encoding="utf-8-sig") if path else sys.stdin.read()
        fmt = _detect_format(path, args.format, text)
        if fmt == "json":
            print(peek_json(text, args.max_depth, args.max_fields))
        elif fmt == "jsonl":
            print(peek_jsonl(text.splitlines(), args.max_fields))
        elif fmt == "tsv":
            print(peek_csv(text, "\t", args.max_fields))
        else:
            print(peek_csv(text, ",", args.max_fields))
        return 0
    except Exception as e:
        print(f"peek-data error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
