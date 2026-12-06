"""fold-log: Deduplicate noisy logs and group repeated patterns/errors."""
from __future__ import annotations

import argparse
import re
import sys
from collections import Counter
from pathlib import Path

_PATTERNS = [
    (re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?"), "<TS>"),
    (re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"), "<UUID>"),
    (re.compile(r"0x[0-9a-fA-F]+"), "<HEX>"),
    (re.compile(r"\b\d+\b"), "<N>"),
]


def normalize_line(line: str) -> str:
    s = line.strip()
    for pat, repl in _PATTERNS:
        s = pat.sub(repl, s)
    return s


def fold_lines(lines: list[str], normalize: bool = True, match: str | None = None) -> tuple[int, list[tuple[int, str]]]:
    rx = re.compile(match, re.IGNORECASE) if match else None
    counts: Counter[str] = Counter()
    samples: dict[str, str] = {}
    total = 0
    for raw in lines:
        s = raw.strip()
        if not s:
            continue
        if rx and not rx.search(s):
            continue
        total += 1
        key = normalize_line(s) if normalize else s
        counts[key] += 1
        if key not in samples:
            samples[key] = s
    ranked = [(cnt, samples[k]) for k, cnt in counts.most_common()]
    return total, ranked


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        prog="fold-log",
        description="Deduplicate noisy logs and show top repeated patterns with counts.",
    )
    p.add_argument("file", nargs="?", help="Log file path (reads stdin if omitted)")
    p.add_argument("-n", "--limit", type=int, default=25, help="Max patterns to show (default: 25)")
    p.add_argument("-m", "--match", help="Only include lines matching regex (case-insensitive)")
    p.add_argument("--raw", action="store_true", help="Disable timestamp/number/UUID normalization")
    args = p.parse_args(argv)

    try:
        text = Path(args.file).read_text(encoding="utf-8", errors="replace") if args.file else sys.stdin.read()
        total, ranked = fold_lines(text.splitlines(), normalize=not args.raw, match=args.match)
        print(f"lines: {total}, unique: {len(ranked)}")
        for cnt, sample in ranked[: args.limit]:
            clipped = sample if len(sample) <= 140 else sample[:137] + "..."
            print(f"[{cnt:>5}] {clipped}")
        if len(ranked) > args.limit:
            print(f"... +{len(ranked) - args.limit} more patterns")
        return 0
    except Exception as e:
        print(f"fold-log error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
