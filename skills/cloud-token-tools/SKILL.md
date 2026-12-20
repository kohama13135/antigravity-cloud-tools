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
- Optional Google Antigravity MCP accelerator plugin ([`agy-fast`](https://github.com/INK-Q/agy-fast), requires Node.js >= 20): add `-s -- --with-agy-fast`
- Optional Android/Kotlin CLI suite (`ktlint`, `ktfmt`, `detekt`, `bundletool`, `diffuse`, `jadx`, `maestro`, `cwebp`/`dwebp`, `resvg`, `oxipng`, `svgo`, `svg2vectordrawable`, `android` CLI): add `-s -- --with-android` (automatically included in `--full`)
- Mode selection:
  - Single-file inspection (CSV/JSON/PDF/Word/PPTX/logs): use `--minimal` (~1-2s, all custom helpers + `uv` + `rtk`)
  - Fast repo search & overview without heavy tools: use `--slim` (all custom helpers + `rtk`, `rg`, `fd`, `tokei`, `eza`)
  - Repository exploration, search, or refactoring: use `--core` (uses 1-request all-in-one prebuilt bundle; add `--fast` to stream-extract without SHA256 verification)
  - Specific tools only: use `--only rg,fd,duckdb`
  - Full suite (adds `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb`, `just`, `mlr`, `biome`, `ty`, `xh`, `hurl`, `oxipng`, `resvg`, `gron`, `rga`, `actionlint`, `taplo`, `shfmt`, `qsv`, `hadolint`, `gitleaks`, `osv-scanner`, `hl`, `hyperfine`, `code2prompt`, `delta`, `yek`, `snip`, `xerj`): use `--full`
  - Pin a specific tag/branch: add `--ref <tag|branch>`
  - Also install this skill locally: add `--with-skill`
- In environments requiring a custom HTTP User-Agent (such as Gemini Task VMs), pass `-A "<required-ua>"` to `curl` and export `CURL_USER_AGENT="<required-ua>"` before running `install.sh`.

## 2. Non-Interactive Shell PATH Note

In non-interactive shell executions where `~/.bashrc` is not sourced automatically, prepend `export PATH="$HOME/.local/bin:$PATH"` (or call `~/.local/bin/<cmd>`) when running installed tools.

## 3. Tool Routing (Prefer CLI Over Full-File Reads)

| Task | Tool | Example |
| :--- | :--- | :--- |
| Repo size, LOC, and complexity | `scc`, `tokei` | `scc --no-cocomo --no-size`, `tokei` |
| Git status, commits, and diff summary | `git-brief`, `delta` | `git-brief`, `git diff \| delta --no-pager` |
| Source code symbol outline + line ranges | `code-outline` | `code-outline src/app.py` |
| Directory tree (gitignore-aware) | `eza` | `eza --tree -L 2 --git-ignore` |
| File and text search | `fd`, `rg` | `fd -e py`, `rg -n "pattern" src/` |
| Search inside PDF/DOCX/ZIP/SQLite | `rga` | `rga -n "keyword" docs/` |
| Flatten JSON for `rg` lookup | `gron` | `gron big.json \| rg "target_key"` |
| AST structural search / rewrite | `ast-grep` (`sg`) | `ast-grep -p 'foo($A)' -l py` |
| Simple literal/regex replace | `sd` | `sd 'old' 'new' file.txt` |
| Move file + rewrite `.md` links | `mv-ref` | `mv-ref old.md docs/new.md --git` |
| Markdown headings / sections | `md-toc`, `mdq` | `md-toc README.md`, `mdq '# Usage' README.md` |
| HTML selector extraction | `htmlq` | `htmlq 'main a' -a href < page.html` |
| JSON / YAML / TOML query & validate | `jq`, `yq`, `taplo` | `yq '.jobs' .github/workflows/ci.yml`, `taplo check` |
| JSON/JSONL/CSV/SQLite schema+sample | `peek-data`, `sql-peek`, `qsv` | `peek-data data.jsonl`, `qsv headers data.csv` |
| Office / PDF / OpenAPI outline | `docx-peek`, `pptx-peek`, `xlsx-peek`, `pdf-toc`, `openapi-peek` | `docx-peek doc.docx`, `pptx-peek deck.pptx` |
| Semantic JSON/CSV diff | `diff-struct` | `diff-struct a.json b.json` |
| Structural code diff | `difft` | `difft a.py b.py` |
| Dedup noisy logs / structured log filter | `fold-log`, `hl`, `rtk` | `fold-log build.log`, `hl app.jsonl -l error`, `rtk pytest` |
| Static checks (CI / Shell / Docker) | `actionlint`, `shellcheck`, `shfmt`, `hadolint` | `actionlint`, `shfmt -d *.sh`, `hadolint Dockerfile` |
| Security / secret / dependency scan | `gitleaks`, `osv-scanner` | `gitleaks detect --no-git -f json`, `osv-scanner .` |
| Benchmark commands concisely | `hyperfine` | `hyperfine --warmup 2 'cmd1' 'cmd2'` |
| Pack repo/dir into LLM prompt | `code2prompt` | `code2prompt src/ --tokens` |
| Python lint / format / type check / dead code | `ruff`, `ty`, `uvx` | `ruff check .`, `ty check`, `uvx skylos .` |
| HTTP client / API test | `xh`, `hurl` | `xh GET https://httpbin.org/get`, `hurl test.hurl` |
| Web search + parallel excerpts | `web-search` | `web-search "query" --fetch 3`, `web-search "topic" --engine hn --days 7` |
| Web page → compact Markdown/meta | `web-peek` | `web-peek https://example.com -q "keyword"`, `web-peek https://docs.site --llms` |
| Encoding/EOL check & safe convert | `text-probe` | `text-probe data.csv`, `text-probe win.txt --to utf-8 --eol lf -i` |
| Safe ZIP/tar peek & Japanese names | `zip-peek`, `ouch` | `zip-peek archive.zip`, `ouch decompress archive.tar.zst` |
| `.env` key diff (no secret leak) | `env-diff`, `dotenv-linter` | `env-diff .env.example .env --strict`, `dotenv-linter` |
| URL/Base64/JWT/hash helper | `url-codec` | `url-codec jwt <token>`, `url-codec parse "https://..."` |
| Image header dimensions/alpha | `img-peek` | `img-peek assets/*.png assets/*.svg` |
| Timestamp UTC/JST & duration diff | `time-conv` | `time-conv 1734672000`, `time-conv 2026-01-01 --diff 2026-01-10` |
| Manifest dependency summary | `dep-peek` | `dep-peek pyproject.toml package.json` |
| Disk / process / DNS / HTTP bench | `dust`, `duf`, `procs`, `doggo`, `oha` | `dust -d 2`, `duf`, `doggo example.com`, `oha --no-tui -n 50 url` |
| Actions security / watch / columns | `zizmor`, `watchexec`, `choose`, `csview`, `bat`, `pastel` | `zizmor .github/workflows/`, `choose 0 2:4 < file`, `bat -pp -r 10:40 file` |
| One-shot repo orientation & dev tools | `repo-pulse` | `repo-pulse`, `repo-pulse /path/to/repo --commits 5` |
| GitHub latest release assets (parallel) | `gh-assets` | `gh-assets sharkdp/bat ouch-org/ouch` |
| Compact command/test runner | `run-compact` | `run-compact -- pytest -q tests/`, `run-compact --ok-lines 0 -- ruff check .` |
| Typo check/fix & fast format | `typos`, `dprint` | `typos`, `typos -w`, `dprint fmt` |
| WebSocket / TLS cert inspection | `websocat`, `step` | `echo ping \| websocat wss://...`, `step certificate inspect https://example.com` |
| Convert CLI output to JSON | `jc` | `ss -tulpn \| jc --ss`, `df -h \| jc --df` |
| Unstructured log aggregation | `agrind` | `cat app.log \| agrind '* \| parse "* *" as lvl,msg \| count by lvl'` |
| Unit/byte/date calc & parallel exec | `fend`, `rust-parallel` | `fend "1.5 GiB to MiB"`, `rust-parallel -i echo {} ::: a b c` |
| PNG/WebP/SVG & VectorDrawable assets | `oxipng`, `resvg`, `cwebp`, `svgo`, `svg2vectordrawable` | `cwebp -q 80 in.png -o out.webp`, `svgo icon.svg`, `svg2vectordrawable -i icon.svg -o ic.xml` |
| Kotlin / Android lint & format | `ktlint`, `ktfmt`, `detekt` | `ktlint`, `ktfmt --google-style src/`, `detekt -i src/` |
| Android APK/AAB inspect & diff | `bundletool`, `diffuse`, `jadx` | `diffuse diff old.apk new.apk`, `bundletool dump manifest --bundle=app.aab` |
| Android CLI & UI E2E tests | `android`, `maestro` | `android info`, `maestro test flow.yaml` |
| JS/TS unused exports / clones | `npx` | `npx knip`, `npx jscpd src` |

## 4. Quick Decision Triggers (Stop & Pick the Right Tool)

- Starting in an unfamiliar repo? Run `repo-pulse` once instead of separate `find`/`git status`/`git log`/`which` calls.
- About to write a Python one-liner to inspect GitHub releases, HTML, encodings, ZIPs, images, `.env`, JWTs, timestamps, or manifests? Stop and use `gh-assets`, `web-peek`, `text-probe`, `zip-peek`, `img-peek`, `env-diff`, `url-codec`, `time-conv`, or `dep-peek`.
- About to parse `ps`/`df`/`ss`/`ls` text with `awk`/`sed`? Pipe through `jc --<cmd> | jq` instead.
- About to run verbose tests/builds? Use `rtk <cmd>` first; use `run-compact -- <cmd>` only for arbitrary commands or Windows.
- About to aggregate raw unstructured logs? Use `fold-log` (dedup) or `agrind` (parse/count/sum).
- About to read a huge file? Use `code-outline`, `md-toc`, `peek-data`, `rg -n`, or `bat -pp -r START:END` first.

## 5. Rules of Thumb

- **No Reinventing the Wheel (Tool-First Policy)**:
  - Before writing ad-hoc Python/shell scripts or proposing a new custom `bin/` helper, check if a bundled CLI or existing helper already solves it: `rg`, `fd`, `sd`, `jq`, `yq`, `gh`, `rtk`, `ouch`, `bat`, `choose`, `csview`, `dust`, `duf`, `procs`, `zizmor`, `dotenv-linter`, `doggo`, `oha`, `pastel`, `watchexec`, `typos`, `websocat`, `jc`, `agrind`, `fend`, `dprint`, `rust-parallel`, `step`, `htmlq`, `mdq`, `difft`, `ast-grep`, `duckdb`, `qsv`, `mlr`, `trafilatura`.
  - Prefer established tools when overlapping:
    - Command compression: `rtk <cmd>` first for supported tools (`pytest`, `git`, `cargo`, `npm`, etc.); use `run-compact -- <cmd>` only for arbitrary commands or Windows where `rtk` is absent.
    - Archives: `zip-peek` when checking CP932 Japanese filenames or zip-slip safety; `ouch` for general compress/decompress.
    - Web extraction: `web-peek` auto-delegates to `trafilatura` (when installed) and `htmlq` (`--selector`); use `web-peek --rich` instead of writing a custom scraper.
    - GitHub releases/API: use `gh` / `gh-assets` (delegates to `gh api`) instead of custom `curl`/`urllib` loops.
  - Only add a new custom `bin/` tool when there is a **clear unmet gap** (token-bounded output guards, secret-safe `.env` handling, CP932 Japanese support, or zero-dep cross-platform Windows sync).
- Never dump >150-line files or verbose test logs into context; inspect structure first with `code-outline`, `md-toc`, `peek-data`, `fold-log`, `git-brief`, `repo-pulse`, `rg -n`, or `tokei`.
- Custom helpers support `--max-lines` (default 200) to prevent accidental output explosions.
- For infrequent or Python-ecosystem analyzers (`skylos`, `deptry`, `lizard`, `complexipy`, `tach`, `code-review-graph`, `jcodemunch-mcp`, `cocoindex-code`, `knip`, `repomix`, `markitdown`), run on-demand via `uvx <tool>` or `npx <tool>` instead of pre-installing.
