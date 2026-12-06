---
name: cloud-token-tools
description: Fast token-efficient CLI toolkit for ephemeral Linux x86_64 cloud VMs (Cloud Antigravity Ubuntu 24.04 and Gemini Task Debian 12). Use when inspecting repositories, large files, logs, JSON/CSV/SQLite/Excel/PDF/OpenAPI data, or doing multi-file search and refactoring in a cloud sandbox, to bootstrap lightweight CLIs in seconds and avoid dumping verbose files into context.
---

# Cloud Token-Efficient CLI Toolkit

Use prebuilt `x86_64` binaries and lightweight Python inspection helpers from `kohama13135/antigravity-cloud-tools` installed into `~/.local/bin` with zero compilation.

## 1. Quick Bootstrap (once per Cloud VM session)

Check if `~/.local/bin/peek-data` exists. If not, clone `https://github.com/kohama13135/antigravity-cloud-tools.git` (shallow clone `--depth 1`) and run its `install.sh` script (using an absolute path to `install.sh`):

```bash
git clone --depth 1 https://github.com/kohama13135/antigravity-cloud-tools.git /tmp/antigravity-cloud-tools
bash /tmp/antigravity-cloud-tools/install.sh --core
export PATH="$HOME/.local/bin:$PATH"
```

- In environments that require a custom HTTP User-Agent (such as Gemini Task VMs), pass `-c http.userAgent="<required-ua>"` to `git clone` and export `CURL_USER_AGENT="<required-ua>"` before running `install.sh`.
- Minimal (~1-2s, custom scripts + `uv` + `rtk`): pass `--minimal`
- Full (adds `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb`): pass `--full`

## 2. Non-Interactive Shell PATH Note

In non-interactive shell executions where `~/.bashrc` is not sourced automatically, prepend `export PATH="$HOME/.local/bin:$PATH"` (or call `~/.local/bin/<cmd>`) when running installed tools.

## 3. Tool Routing (Prefer CLI Over Full-File Reads)

| Task | Tool | Example |
| :--- | :--- | :--- |
| Repo size and language breakdown | `tokei` | `tokei` |
| Directory tree (gitignore-aware) | `eza` | `eza --tree -L 2 --git-ignore` |
| File and text search | `fd`, `rg` | `fd -e py`, `rg -n "pattern" src/` |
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

## 4. Rules of Thumb

- Never dump >150-line files or verbose test logs into context; inspect structure first with `md-toc`, `peek-data`, `fold-log`, `rg -n`, or `tokei`.
- For infrequent analyzers (`vulture`, `deptry`, `lizard`, `knip`, `repomix`, `markitdown`), run on-demand via `uvx <tool>` or `npx <tool>` instead of pre-installing.
