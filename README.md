# antigravity-cloud-tools

Token-efficient CLI toolkit designed for ephemeral Linux `x86_64` cloud VMs (**Cloud Antigravity** Ubuntu 24.04, **Gemini Task** Debian 12, and **Google AI Studio Build**).
Zero compilation — installs custom Python helpers and prebuilt Linux `x86_64` binaries into `~/.local/bin` in a few seconds (2-3s via prebuilt GitHub Release bundles).

## Quick Start (GitHub One-Liner)

### Linux `x86_64` (Cloud Antigravity / Gemini Task)

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
export PATH="$HOME/.local/bin:$PATH"
```

- Pin a release tag: `... | bash -s -- --core --ref v0.1.0`
- Also install the agent skill (`~/.agents/skills/cloud-token-tools/SKILL.md`): add `--with-skill`
- Also install [`agy-fast`](https://github.com/INK-Q/agy-fast) MCP accelerator plugin (`~/.gemini/config/plugins/agy-fast`, requires Node.js >= 20): add `--with-agy-fast`
- Also install Android/Kotlin UI, lint, APK/AAB, and E2E CLI tools (`ktlint`, `ktfmt`, `detekt`, `bundletool`, `diffuse`, `jadx`, `maestro`, `cwebp`/`dwebp`, `resvg`, `oxipng`, `svgo`, `svg2vectordrawable`, `android` CLI): add `--with-android` (automatically included in `--full`)
- Fallback when `curl` piping is restricted:
  ```bash
  git clone --depth 1 https://github.com/kohama13135/antigravity-cloud-tools.git /tmp/antigravity-cloud-tools
  bash /tmp/antigravity-cloud-tools/install.sh --core
  ```

### Windows (Sync Custom Helpers & `ai-kit` from GitHub)

```powershell
irm https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.ps1 | iex
```

Syncs the 25 custom Python commands (`bin/*` + `ai-kit`) into `%USERPROFILE%\.local\bin` so GitHub remains the single source of truth across both Cloud Linux and local Windows.

### Modes

| Mode | Command | What it installs |
| :--- | :--- | :--- |
| **Core** (default) | `bash install.sh --core` | 25 custom commands + `uv`, `rtk`, `rg`, `fd`, `sd`, `jq`, `yq`, `gh`, `shellcheck`, `tokei`, `scc`, `eza`, `mdq`, `htmlq`, `difft`, `ast-grep` (`sg`), `ruff` |
| **Slim** | `bash install.sh --slim` | 25 custom commands + `rtk`, `rg`, `fd`, `tokei`, `eza` (ultra-lightweight repo search/inspect) |
| **Minimal** | `bash install.sh --minimal` | 25 custom commands + `uv`, `rtk` |
| **Full** | `bash install.sh --full` | Core + `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb`, `just`, `mlr`, `biome`, `ty`, `xh`, `hurl`, `oxipng`, `resvg`, `gron`, `rga`, `actionlint`, `taplo`, `shfmt`, `qsv`, `hadolint`, `gitleaks`, `osv-scanner`, `hl`, `hyperfine`, `code2prompt`, `delta`, `yek`, `snip`, `xerj`, `ouch`, `dust`, `duf`, `procs`, `choose`, `bat`, `csview`, `zizmor`, `dotenv-linter`, `doggo`, `watchexec`, `pastel`, `oha`, `typos`, `websocat`, `jc`, `agrind`, `fend`, `dprint`, `rust-parallel`, `step` |
| **Selective** | `bash install.sh --only rg,fd,duckdb` | 25 custom commands + specified binaries only |

- Uses single-request all-in-one prebuilt bundles from `bundles-latest` GitHub Release (prefers `.tar.zst` when `zstd` is available, fetches `SHA256SUMS.txt` in parallel, and includes custom helpers to skip the repo archive download). Add `--fast` (`--no-verify`) to stream-extract directly without SHA256 verification. Falls back automatically to parallel upstream downloads.
- Supports `CURL_USER_AGENT` and `GITHUB_TOKEN` environment variables.

## Included Custom Tools

- **`ai-kit`** (`packages/ai-kit`):
  - `peek-data`: Compact schema, counts, and 1-row sample for JSON / JSONL / CSV / SQLite
  - `diff-struct`: Semantic diff for JSON / CSV
  - `fold-log`: Deduplicate noisy logs and stack traces
- **`bin/` helpers** (all include `--max-lines` output guards where applicable):
  - `code-outline`: Source code class/function outline with line ranges (zero deps)
  - `dep-peek`: Dependency summary for `pyproject.toml`, `package.json`, `Cargo.toml`, `go.mod`, `build.gradle(.kts)` (zero deps)
  - `docx-peek`: Word `.docx` heading & structure outline (zero deps)
  - `env-diff`: Compare `.env` files by key presence only — never exposes secret values (zero deps)
  - `gh-assets`: Parallel GitHub latest-release asset lookup with 1-line-per-repo output (zero deps)
  - `git-brief`: Compact git status, recent commits, and diff stat (zero deps)
  - `img-peek`: Image format, dimensions, alpha, and size for PNG/JPEG/GIF/WebP/BMP/SVG (zero deps)
  - `md-toc`: Markdown heading outline with line numbers (zero deps)
  - `mv-ref`: Move files/dirs and automatically rewrite relative Markdown links (zero deps)
  - `pptx-peek`: PowerPoint `.pptx` slide title & text outline (zero deps)
  - `repo-pulse`: One-shot compact repo orientation (git branch/dirty/commits, top-level tree, manifests, CI, available tools) (zero deps)
  - `run-compact`: Run any command with exit status, elapsed time, and bounded tail output (zero deps)
  - `sql-peek`: SQLite schema, row counts, and sample rows (zero deps)
  - `text-probe`: Encoding (UTF-8/BOM/CP932/EUC-JP), EOL (LF/CRLF/MIXED), NUL diagnostic & safe converter (zero deps)
  - `time-conv`: Unix (s/ms/ns) ↔ ISO8601 ↔ UTC/JST/offset conversion and duration diffs (zero deps)
  - `url-codec`: URL/Base64/Base64URL encode-decode, JWT payload viewer, hash, and URL parser (zero deps)
  - `web-peek`: Fetch Web pages into clean Markdown, headings, links, or metadata with caching, parallel batch dedup, query-focused excerpts, GitHub raw rewriting, and `llms.txt` discovery (zero deps; auto-uses `trafilatura` when installed or with `--rich`)
  - `web-search`: Multi-engine Web search CLI (`auto`: `TAVILY_API_KEY` → `EXA_API_KEY` → `BRAVE_API_KEY` → `SEARXNG_URL` → DuckDuckGo fallback; plus `hn`, `arxiv`, `github`) with caching and `--fetch K` parallel excerpts (zero deps)
  - `zip-peek`: Safe ZIP/tar inspection with CP932 Japanese filename decoding and zip-slip protection (zero deps)
  - `openapi-peek`: Compact OpenAPI endpoint summary (auto-installs `pyyaml` on first use)
  - `pdf-toc`: PDF outline / page count (auto-installs `pymupdf` on first use)
  - `xlsx-peek`: Excel sheet names, headers, and row counts (auto-installs `openpyxl` on first use)

## Custom Skill & Templates

- **Agent Skill**: See [skills/cloud-token-tools/SKILL.md](skills/cloud-token-tools/SKILL.md) for the ready-to-use Cloud Antigravity & Gemini Task skill definition, or install it directly with `--with-skill` (Linux) / `-WithSkill` (Windows).
- **Google AI Studio Build**: See [templates/ai-studio-build.md](templates/ai-studio-build.md) for copy-pasteable System Instructions and one-liner bootstrap prompts.

## Releases & CI

- **CI (`.github/workflows/ci.yml`)**: Runs `ruff`, `shellcheck`, `pytest`, and an `install.sh --minimal` smoke test on every push and PR to `main`.
- **Prebuilt Bundles (`.github/workflows/bundle-release.yml`)**: Rebuilds and smoke-tests `minimal`/`core`/`full` Linux `x86_64` bundles on Ubuntu 24.04 & Debian 12 weekly and on `main` updates, publishing to `bundles-latest`.
- **Tagged Releases (`.github/workflows/release.yml`)**: Pushing a `v*` tag runs full lint/tests and automatically publishes a versioned GitHub Release.
