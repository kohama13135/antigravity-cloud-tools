---
name: cloud-token-tools
description: Fast token-efficient CLI toolkit for Cloud Antigravity (Ubuntu 24.04 x86_64). Use at the start of a cloud session to bootstrap lightweight search, inspection, diff, log-folding, and refactoring CLIs in seconds, and prefer them over reading large files or dumping verbose logs.
---

# Cloud Token-Efficient CLI Toolkit

## 1. Quick Bootstrap (once per Cloud VM session)

Check if `~/.local/bin/peek-data` exists. If not, install in ~3–5 seconds (no compilation):

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash
export PATH="$HOME/.local/bin:$PATH"
```

- Minimal (~1–2s, custom scripts + `uv` + `rtk`): add `-s -- --minimal`
- Full (adds `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb`): add `-s -- --full`

## 2. Tool Routing (Prefer CLI Over Full-File Reads)

| Task | Tool | Example |
| :--- | :--- | :--- |
| Repo size & language breakdown | `tokei` | `tokei` |
| Directory tree (gitignore-aware) | `eza` | `eza --tree -L 2 --git-ignore` |
| File / text search | `fd`, `rg` | `fd -e py`, `rg -n "pattern" src/` |
| AST structural search / rewrite | `ast-grep` (`sg`) | `ast-grep -p 'foo($A)' -l py` |
| Simple literal/regex replace | `sd` | `sd 'old' 'new' file.txt` |
| Move file + rewrite `.md` links | `mv-ref` | `mv-ref old.md docs/new.md --git` |
| Markdown headings / sections | `md-toc`, `mdq` | `md-toc README.md`, `mdq '# Usage' README.md` |
| HTML selector extraction | `htmlq` | `htmlq 'main a' -a href < page.html` |
| JSON / YAML query | `jq`, `yq` | `yq '.jobs' .github/workflows/ci.yml` |
| JSON/JSONL/CSV/SQLite schema+sample | `peek-data`, `sql-peek` | `peek-data data.jsonl`, `sql-peek app.db` |
| OpenAPI / PDF / Excel outline | `openapi-peek`, `pdf-toc`, `xlsx-peek` | `openapi-peek spec.yaml` |
| Semantic JSON/CSV diff | `diff-struct` | `diff-struct a.json b.json` |
| Structural code diff | `difft` | `difft a.py b.py` |
| Dedup noisy logs / errors | `fold-log`, `rtk` | `fold-log build.log`, `rtk pytest` |
| Python lint / format / dead code | `ruff`, `uvx` | `ruff check .`, `uvx vulture src --min-confidence 80` |
| JS/TS unused exports / clones | `npx` | `npx knip`, `npx jscpd src` |

## 3. Rules of Thumb

- Never dump >150-line files or verbose test logs into context; inspect structure first with `md-toc`, `peek-data`, `fold-log`, `rg -n`, or `tokei`.
- For infrequent analyzers (`vulture`, `deptry`, `lizard`, `knip`, `repomix`, `markitdown`), run on-demand via `uvx <tool>` or `npx <tool>` instead of pre-installing.
