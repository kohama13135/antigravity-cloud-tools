# antigravity-cloud-tools

Token-efficient CLI toolkit designed for ephemeral Linux `x86_64` cloud VMs (**Cloud Antigravity** Ubuntu 24.04 and **Gemini Task** Debian 12) as well as **Android `aarch64`** (**antigravity-android** / `com.agy` / Termux Bionic) and **Linux `aarch64`**.
Zero compilation — installs custom Python helpers and prebuilt binaries into `~/.local/bin` (or uses `pkg` + static/musl ARM64 binaries on Android).

## Quick Start (GitHub One-Liner)

### Linux `x86_64` (Cloud Antigravity / Gemini Task)

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
export PATH="$HOME/.local/bin:$PATH"
```

### Android `aarch64` (`antigravity-android` / Termux)

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
```

- Automatically detects Android Bionic (`aarch64`), installs `python` and available Bionic-native ARM64 packages (`ripgrep`, `fd`, `tokei`, `eza`, `uv`, `sd`, `yq`, `difftastic`, `ast-grep`, `ruff`, `dasel`, `lychee`, `duckdb`) in a single `pkg` batch, and fetches static/musl ARM64 GitHub releases (such as `rtk` and `f2`) without requiring `python3` to resolve release URLs.
- Symlinks installed commands into `$PREFIX/bin` (skipping existing `pkg` binaries so nothing is overwritten) so they work immediately in new non-login agent shell sessions without `export PATH=...` (pass `--no-link` to skip).
- Also creates/updates `~/.profile` and `~/.bashrc` for interactive shells (pass `--no-rc` to skip).
- Pass `--no-pkg` to skip `pkg` and fetch only static/musl ARM64 binaries from GitHub Releases.
- Checks executable compatibility before installing to avoid `x86_64` or `glibc`-only binaries on Bionic.
- Tools without official Linux `aarch64` prebuilts (`mdq`, `htmlq`, `ruplacer`) are cleanly skipped with an info note (install via `cargo install` if needed).

- Pin a release tag: `... | bash -s -- --core --ref v0.1.0`
- Also install the agent skill (`~/.agents/skills/cloud-token-tools/SKILL.md`): add `--with-skill`
- Fallback when `curl` piping is restricted:
  ```bash
  git clone --depth 1 https://github.com/kohama13135/antigravity-cloud-tools.git /tmp/antigravity-cloud-tools
  bash /tmp/antigravity-cloud-tools/install.sh --core
  ```

### Windows (Sync Custom Helpers & `ai-kit` from GitHub)

```powershell
irm https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.ps1 | iex
```

Syncs the 13 custom Python commands (`bin/*` + `ai-kit`) into `%USERPROFILE%\.local\bin` so GitHub remains the single source of truth across both Cloud Linux and local Windows.

### Modes

| Mode | Command | What it installs |
| :--- | :--- | :--- |
| **Core** (default) | `bash install.sh --core` | 13 custom commands + `uv`, `rtk`, `rg`, `fd`, `sd`, `yq`, `tokei`, `eza`, `mdq`, `htmlq`, `difft`, `ast-grep` (`sg`), `ruff` |
| **Slim** | `bash install.sh --slim` | 13 custom commands + `rtk`, `rg`, `fd`, `tokei`, `eza` (ultra-lightweight repo search/inspect) |
| **Minimal** | `bash install.sh --minimal` | 13 custom commands + `uv`, `rtk` |
| **Full** | `bash install.sh --full` | Core + `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb` |
| **Selective** | `bash install.sh --only rg,fd,duckdb` | 13 custom commands + specified binaries only |

- Uses single-request all-in-one prebuilt bundles from `bundles-latest` GitHub Release (prefers `.tar.zst` when `zstd` is available, accelerates `.tar.gz` with `pigz` when present, fetches `SHA256SUMS.txt` in parallel, and streams download + SHA256 verification + atomic staging extraction in a single pass). Add `--fast` (`--no-verify`) to stream-extract directly into `BIN_DIR`. Falls back automatically to parallel upstream downloads with header-only release tag resolution, optional `urls.tsv` / `custom-tools.tar.gz` fast paths, and overlapped `pkg` + GitHub downloads on Android.
- Supports `CURL_USER_AGENT`, `GITHUB_TOKEN`, `GITHUB_BASE`, and `GITHUB_API_BASE` environment variables.

## Included Custom Tools

- **`ai-kit`** (`packages/ai-kit`):
  - `peek-data`: Compact schema, counts, and 1-row sample for JSON / JSONL / CSV / SQLite
  - `diff-struct`: Semantic diff for JSON / CSV
  - `fold-log`: Deduplicate noisy logs and stack traces
- **`bin/` helpers** (all include `--max-lines` output guards):
  - `code-outline`: Source code class/function outline with line ranges (zero deps)
  - `git-brief`: Compact git status, recent commits, and diff stat (zero deps)
  - `docx-peek`: Word `.docx` heading & structure outline (zero deps)
  - `pptx-peek`: PowerPoint `.pptx` slide title & text outline (zero deps)
  - `md-toc`: Markdown heading outline with line numbers
  - `mv-ref`: Move files/dirs and automatically rewrite relative Markdown links
  - `sql-peek`: SQLite schema, row counts, and sample rows
  - `openapi-peek`: Compact OpenAPI endpoint summary (auto-installs `pyyaml` on first use)
  - `pdf-toc`: PDF outline / page count (auto-installs `pymupdf` on first use)
  - `xlsx-peek`: Excel sheet names, headers, and row counts (auto-installs `openpyxl` on first use)

## Custom Skill

See [skills/cloud-token-tools/SKILL.md](skills/cloud-token-tools/SKILL.md) for the ready-to-use Cloud Antigravity & Gemini Task skill definition, or install it directly with `--with-skill` (Linux) / `-WithSkill` (Windows).

## Releases & CI

- **CI (`.github/workflows/ci.yml`)**: Runs `ruff`, `shellcheck`, `pytest`, and an `install.sh --minimal` smoke test on every push and PR to `main`.
- **Prebuilt Bundles (`.github/workflows/bundle-release.yml`)**: Rebuilds and smoke-tests `minimal`/`core`/`full` Linux `x86_64` bundles on Ubuntu 24.04 & Debian 12 weekly and on `main` updates, publishing to `bundles-latest`.
- **Tagged Releases (`.github/workflows/release.yml`)**: Pushing a `v*` tag runs full lint/tests and automatically publishes a versioned GitHub Release.
