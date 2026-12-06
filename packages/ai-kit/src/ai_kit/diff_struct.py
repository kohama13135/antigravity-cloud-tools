"""diff-struct: Semantic structural diff for JSON or CSV files."""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path
from typing import Any


def _fmt(val: Any, width: int = 50) -> str:
    s = json.dumps(val, ensure_ascii=False)
    return s if len(s) <= width else s[: width - 3] + "..."


def diff_json(a: Any, b: Any, path: str = "$", ignore_list_order: bool = False) -> list[str]:
    if type(a) is not type(b):
        return [f"~ {path}: {_fmt(a)} -> {_fmt(b)}"]
    if isinstance(a, dict):
        diffs: list[str] = []
        keys = sorted(set(a) | set(b))
        for k in keys:
            sub = f"{path}.{k}"
            if k not in a:
                diffs.append(f"+ {sub}: {_fmt(b[k])}")
            elif k not in b:
                diffs.append(f"- {sub}: {_fmt(a[k])}")
            else:
                diffs.extend(diff_json(a[k], b[k], sub, ignore_list_order))
        return diffs
    if isinstance(a, list):
        if ignore_list_order and all(not isinstance(x, (dict, list)) for x in a + b):
            sa, sb = sorted(a, key=str), sorted(b, key=str)
            if sa == sb:
                return []
            return [f"~ {path}: {_fmt(a)} -> {_fmt(b)}"]
        diffs = []
        n = max(len(a), len(b))
        for i in range(n):
            sub = f"{path}[{i}]"
            if i >= len(a):
                diffs.append(f"+ {sub}: {_fmt(b[i])}")
            elif i >= len(b):
                diffs.append(f"- {sub}: {_fmt(a[i])}")
            else:
                diffs.extend(diff_json(a[i], b[i], sub, ignore_list_order))
        return diffs
    if a != b:
        return [f"~ {path}: {_fmt(a)} -> {_fmt(b)}"]
    return []


def diff_csv(path_a: Path, path_b: Path, key: str | None) -> list[str]:
    with path_a.open(encoding="utf-8-sig", newline="") as fa:
        ra = list(csv.DictReader(fa))
        cols_a = list(ra[0].keys()) if ra else []
    with path_b.open(encoding="utf-8-sig", newline="") as fb:
        rb = list(csv.DictReader(fb))
        cols_b = list(rb[0].keys()) if rb else []

    diffs: list[str] = []
    if cols_a != cols_b:
        added = [c for c in cols_b if c not in cols_a]
        removed = [c for c in cols_a if c not in cols_b]
        if added:
            diffs.append(f"+ cols: {added}")
        if removed:
            diffs.append(f"- cols: {removed}")

    if key:
        map_a = {r.get(key, ""): r for r in ra}
        map_b = {r.get(key, ""): r for r in rb}
        for k in sorted(set(map_a) | set(map_b)):
            if k not in map_a:
                diffs.append(f"+ row[{key}={k}]")
            elif k not in map_b:
                diffs.append(f"- row[{key}={k}]")
            else:
                for c in sorted(set(map_a[k]) | set(map_b[k])):
                    va, vb = map_a[k].get(c), map_b[k].get(c)
                    if va != vb:
                        diffs.append(f"~ row[{key}={k}].{c}: {_fmt(va)} -> {_fmt(vb)}")
    else:
        for i in range(max(len(ra), len(rb))):
            if i >= len(ra):
                diffs.append(f"+ row[{i}]")
            elif i >= len(rb):
                diffs.append(f"- row[{i}]")
            else:
                for c in sorted(set(ra[i]) | set(rb[i])):
                    va, vb = ra[i].get(c), rb[i].get(c)
                    if va != vb:
                        diffs.append(f"~ row[{i}].{c}: {_fmt(va)} -> {_fmt(vb)}")
    return diffs


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        prog="diff-struct",
        description="Semantic structural diff for two JSON or CSV files.",
    )
    p.add_argument("a", help="Left (old) file path")
    p.add_argument("b", help="Right (new) file path")
    p.add_argument("--key", help="CSV key column for row matching")
    p.add_argument("--ignore-list-order", action="store_true", help="Ignore order of primitive JSON lists")
    p.add_argument("-n", "--limit", type=int, default=50, help="Max diff lines (default: 50)")
    args = p.parse_args(argv)

    try:
        pa, pb = Path(args.a), Path(args.b)
        if pa.suffix.lower() == ".csv" or pb.suffix.lower() == ".csv":
            diffs = diff_csv(pa, pb, args.key)
        else:
            ja = json.loads(pa.read_text(encoding="utf-8-sig"))
            jb = json.loads(pb.read_text(encoding="utf-8-sig"))
            diffs = diff_json(ja, jb, ignore_list_order=args.ignore_list_order)

        if not diffs:
            print("no differences")
            return 0
        for line in diffs[: args.limit]:
            print(line)
        if len(diffs) > args.limit:
            print(f"... +{len(diffs) - args.limit} more differences (total {len(diffs)})")
        return 1
    except Exception as e:
        print(f"diff-struct error: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
