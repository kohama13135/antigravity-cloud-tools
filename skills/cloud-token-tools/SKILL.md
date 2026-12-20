---
name: cloud-token-tools
description: Fast token-efficient CLI toolkit for ephemeral Linux x86_64 cloud environments (Cloud Antigravity Ubuntu 24.04, Gemini Task Debian 12, and Google AI Studio containers). Use when inspecting repositories, large files, logs, JSON/CSV/SQLite/Excel/Word/PowerPoint/PDF/OpenAPI data, or doing multi-file search and refactoring to bootstrap lightweight CLIs in seconds and avoid dumping verbose files into context.
---

# Cloud Token-Efficient CLI Toolkit

Use prebuilt `x86_64` binaries and lightweight Python inspection helpers from `kohama13135/antigravity-cloud-tools` with zero compilation.

## 1. Quick Bootstrap (once per ephemeral session)

The installer automatically picks a writable directory already on `PATH` (for example `~/.local/bin` on Antigravity Cloud or `/home/appuser/.local/bin` on Google AI Studio when `HOME=/root`), derives `LIB_DIR` relative to `BIN_DIR`, and skips quickly if the requested mode is already installed.

### Google AI Studio (fastest — 14.5 MB `.tar.gz` / 10.7 MB `.tar.zst`, stream-extracted)

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --ai-studio
```

### Antigravity Cloud / Gemini Task (default `--core` — 96.8 MB `.tar.gz` / 74.0 MB `.tar.zst`)

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
```

- Fallback when `curl` piping is restricted:
  ```bash
  git clone --depth 1 https://github.com/kohama13135/antigravity-cloud-tools.git /tmp/antigravity-cloud-tools
  bash /tmp/antigravity-cloud-tools/install.sh --core
  ```
- Mode selection:
  - `--ai-studio` / `--web`: ultra-fast stream install of `slim` (`rtk`, `rg`, `fd`, `tokei`, `eza` + all custom helpers; add `--verify` to enforce SHA256 check)
  - `--minimal`: single-file inspection (`uv`, `rtk` + all custom helpers, ~26.5 MB `.tar.gz`)
  - `--slim`: fast repo search without heavy analyzers (~14.5 MB `.tar.gz`)
  - `--core`: full exploration, diffing, and refactoring (~96.8 MB `.tar.gz`; add `--fast` to skip SHA256 buffering)
  - `--full`: adds `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb` (~552.8 MB `.tar.gz`; use only when needed on ephemeral VMs)
  - `--only rg,fd,duckdb`: selective upstream downloads only
  - `--ref <tag|branch>`: pin a specific release tag or branch
  - `--with-skill`: also install this skill locally
  - `--force`: reinstall even when `.installed-mode` already matches
  - `--check`: verify `BIN_DIR`, `LIB_DIR`, `PATH_STATUS`, and installed tools
- In environments requiring a custom HTTP User-Agent (such as Gemini Task VMs), pass `-A "<required-ua>"` to `curl` and export `CURL_USER_AGENT="<required-ua>"`.

## 2. Environment Notes (Non-Interactive Shells & AI Studio)

- On **Google AI Studio**, `HOME` may be `/root` while `PATH` contains `/home/appuser/.local/bin`. `install.sh` auto-detects that directory and places `ai-kit` under `/home/appuser/.local/lib/ai-kit` with relative wrapper lookup so both `root` and `appuser` can run `peek-data`, `diff-struct`, and `fold-log`.
- If a container resets, re-run the bootstrap one-liner.
- Non-interactive shells do not source `~/.bashrc`. Check `install.sh --check` output; if `PATH_STATUS=missing`, prepend `export PATH="<BIN_DIR>:$PATH"`.
- In AI Studio Build, install via the `curl` one-liner instead of importing this CLI repository as an app project (otherwise platform migration may convert it into a web app).

## 3. Tool Routing (Prefer CLI Over Full-File Reads)

| Task | Tool | Example |
| :--- | :--- | :--- |
| Repo size and language breakdown | `tokei` | `tokei` |
| Git status, commits, and diff summary | `git-brief` | `git-brief` (skip when `.git` is absent) |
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
| Python lint / format / dead code | `ruff`, `uvx` | `ruff check .`, `uvx vulture src --min-confidence 80` |
| JS/TS unused exports / clones | `npx` | `npx knip`, `npx jscpd src` |

## 4. Rules of Thumb

- Never dump >150-line files or verbose test logs into context; inspect structure first with `code-outline`, `md-toc`, `peek-data`, `fold-log`, `git-brief`, `rg -n`, or `tokei`.
- Custom helpers support `--max-lines` (default 200) to prevent accidental output explosions.
- For infrequent analyzers (`vulture`, `deptry`, `lizard`, `knip`, `repomix`, `markitdown`), run on-demand via `uvx <tool>` or `npx <tool>` instead of pre-installing.
