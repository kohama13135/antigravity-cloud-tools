---
name: cloud-token-tools
description: Fast token-efficient CLI toolkit for ephemeral Linux x86_64 cloud VMs (Cloud Antigravity Ubuntu 24.04, Gemini Task Debian 12, and Google AI Studio Build). Use when inspecting repositories, large files, logs, JSON/CSV/SQLite/Excel/Word/PowerPoint/PDF/OpenAPI data, or doing multi-file search and refactoring in a cloud sandbox, to bootstrap lightweight CLIs in seconds and avoid dumping verbose files into context.
---

# Cloud Token-Efficient CLI Toolkit

Use prebuilt `x86_64` binaries and lightweight Python inspection helpers from `kohama13135/antigravity-cloud-tools` installed into `~/.local/bin` with zero compilation.

## 1. Quick Bootstrap (once per Cloud VM session)

Check if `~/.local/bin/peek-data` exists. If not, run the GitHub one-liner installer directly:

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
export PATH="$HOME/.local/bin:$PATH"
```

- Fallback when `curl` piping is restricted:
  ```bash
  git clone --depth 1 https://github.com/kohama13135/antigravity-cloud-tools.git /tmp/antigravity-cloud-tools
  bash /tmp/antigravity-cloud-tools/install.sh --core
  export PATH="$HOME/.local/bin:$PATH"
  ```
- Mode selection:
  - Single-file inspection (CSV/JSON/PDF/Word/PPTX/logs): use `--minimal` (~1-2s, all custom helpers + `uv` + `rtk`)
  - Fast repo search & overview without heavy tools: use `--slim` (all custom helpers + `rtk`, `rg`, `fd`, `tokei`, `eza`)
  - Repository exploration, search, or refactoring: use `--core` (uses 1-request all-in-one prebuilt bundle; add `--fast` to stream-extract without SHA256 verification)
  - Specific tools only: use `--only rg,fd,duckdb`
  - Full suite (adds `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb`, `just`, `mlr`, `biome`, `ty`, `xh`, `hurl`, `oxipng`, `resvg`): use `--full`
  - Pin a specific tag/branch: add `--ref <tag|branch>`
  - Also install this skill locally: add `--with-skill`
- In environments requiring a custom HTTP User-Agent (such as Gemini Task VMs), pass `-A "<required-ua>"` to `curl` and export `CURL_USER_AGENT="<required-ua>"` before running `install.sh`.

## 2. Non-Interactive Shell PATH Note

In non-interactive shell executions where `~/.bashrc` is not sourced automatically, prepend `export PATH="$HOME/.local/bin:$PATH"` (or call `~/.local/bin/<cmd>`) when running installed tools.

## 3. Tool Routing (Prefer CLI Over Full-File Reads)

| Task | Tool | Example |
| :--- | :--- | :--- |
| Repo size, LOC, and complexity | `scc`, `tokei` | `scc --no-cocomo --no-size`, `tokei` |
| Git status, commits, and diff summary | `git-brief` | `git-brief` |
| Source code symbol outline + line ranges | `code-outline` | `code-outline src/app.py` |
| Directory tree (gitignore-aware) | `eza` | `eza --tree -L 2 --git-ignore` |
| File and text search | `fd`, `rg` | `fd -e py`, `rg -n "pattern" src/` |
| AST structural search / rewrite | `ast-grep` (`sg`) | `ast-grep -p 'foo($A)' -l py` |
| Simple literal/regex replace | `sd` | `sd 'old' 'new' file.txt` |
| Move file + rewrite `.md` links | `mv-ref` | `mv-ref old.md docs/new.md --git` |
| Markdown headings / sections | `md-toc`, `mdq` | `md-toc README.md`, `mdq '# Usage' README.md` |
| HTML selector extraction | `htmlq` | `htmlq 'main a' -a href < page.html` |
| JSON / YAML query | `jq`, `yq` | `yq '.jobs' .github/workflows/ci.yml` |
| JSON/JSONL/CSV/SQLite schema+sample | `peek-data`, `sql-peek` | `peek-data data.jsonl`, `sql-peek app.db` |
| Office / PDF / OpenAPI outline | `docx-peek`, `pptx-peek`, `xlsx-peek`, `pdf-toc`, `openapi-peek` | `docx-peek doc.docx`, `pptx-peek deck.pptx` |
| Semantic JSON/CSV diff | `diff-struct` | `diff-struct a.json b.json` |
| Structural code diff | `difft` | `difft a.py b.py` |
| Dedup noisy logs / errors | `fold-log`, `rtk` | `fold-log build.log`, `rtk pytest` |
| Python lint / format / type check / dead code | `ruff`, `ty`, `uvx` | `ruff check .`, `ty check`, `uvx skylos .` |
| HTTP client / API test | `xh`, `hurl` | `xh GET https://httpbin.org/get`, `hurl test.hurl` |
| PNG optimize / SVG render | `oxipng`, `resvg` | `oxipng -o 4 img.png`, `resvg icon.svg icon.png` |
| JS/TS unused exports / clones | `npx` | `npx knip`, `npx jscpd src` |

## 4. Rules of Thumb

- Never dump >150-line files or verbose test logs into context; inspect structure first with `code-outline`, `md-toc`, `peek-data`, `fold-log`, `git-brief`, `rg -n`, or `tokei`.
- Custom helpers support `--max-lines` (default 200) to prevent accidental output explosions.
- For infrequent or Python-ecosystem analyzers (`skylos`, `deptry`, `lizard`, `complexipy`, `tach`, `code-review-graph`, `jcodemunch-mcp`, `cocoindex-code`, `knip`, `repomix`, `markitdown`), run on-demand via `uvx <tool>` or `npx <tool>` instead of pre-installing.
