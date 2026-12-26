# antigravity-cloud-tools

Token-efficient CLI toolkit designed for ephemeral Linux `x86_64` cloud VMs (**Cloud Antigravity** Ubuntu 24.04 and **Gemini Task** Debian 12) as well as **Android `aarch64`** (**antigravity-android** / `com.agy` / Termux Bionic) and **Linux `aarch64`**.
Zero compilation — installs custom Python helpers and prebuilt binaries into `~/.local/bin` (or uses `pkg` + static/musl ARM64 binaries on Android).

## Quick Start (GitHub One-Liner)

### Linux `x86_64` (Cloud Antigravity / Gemini Task — Canonical Entry Points)

**Recommended: prebuilt bundle via `install.sh`** (uses `zstd` / `pyzstd` / early-bootstrapped `ouch` for the 420MB `.tar.zst` bundle, delegates multi-connection downloads to `aria2c` when installed or falls back to 8-way HTTP `Range`, overlaps `npm` install with bundle download, and verifies SHA256 strictly):

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --full && export PATH="$HOME/.local/bin:$PATH"
```

**Companion CLI (`agct`)** — Python stdlib only for lifecycle management (`setup` / `update` / `auth` / `doctor`):

```bash
mkdir -p "$HOME/.local/bin" && curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/bin/agct -o "$HOME/.local/bin/agct" && chmod +x "$HOME/.local/bin/agct" && "$HOME/.local/bin/agct" setup full && export PATH="$HOME/.local/bin:$PATH"
```

**Declarative `mise.toml` (`aqua:` / `github:` / `npm:`)** — single source of truth for reproducible individual installs with `mise.lock` (uses built-in `aqua:` registry verification where available, zero deprecated `ubi:`):

```bash
MISE_CONFIG_FILE=./mise.toml mise install --yes --jobs 8
# Or delegate install.sh non-bundle / --only installs to mise automatically:
bash install.sh --only jq,rg,gh --use-mise
```

Optional GitHub private-repo login (always run separately from install to avoid execution-policy blocks):

```bash
env -u GITHUB_TOKEN -u GH_TOKEN gh auth login --hostname github.com --git-protocol https --scopes repo --web && env -u GITHUB_TOKEN -u GH_TOKEN gh auth setup-git --hostname github.com
```

- **Bundled `agct` commands**: `agct setup [tier]` (install + PATH + GitHub auth), `agct update` (instant SHA256 skip when current), `agct auth` (browser OAuth, or non-interactive fine-grained PAT via `AGCT_GH_TOKEN` / `--token-file <path>`, or `--logout`), `agct doctor` (`--json` supported).
- **Zero-command startup (GHCR / Dev Container)**: `.github/workflows/cloud-tools-image.yml` publishes pre-baked images to `ghcr.io/kohama13135/antigravity-cloud-tools:{full,core,slim,latest}` (also usable via `.devcontainer/devcontainer.json`). Local build: `docker build -f docker/Dockerfile.cloud-tools --build-arg TIER=full -t agct-tools .`
- **Short-named Home bundles**: `.github/workflows/home-bundle-release.yml` also publishes `<tier>.tgz` aliases in `bundles-latest` and date-pinned `bundles-YYYYMMDD` releases for the Install Builder workbench.

### Google AI Studio (Auto Diff Install — Web & Android)

Google AI Studio runs its own managed container images (`.devcontainer/devcontainer.json` and `docker/Dockerfile.cloud-tools` are not auto-applied). Paste this **single command** to detect the container (`web` / `android`), list host tools (`node`, `bun`, `firebase`, `playwright-cli`, `tsx`, `ffmpeg`, `java`, `gradle`, `adb`, etc.), install **only the missing diff** via `install.sh --only`, refresh `PATH`, and verify:

```bash
bash scripts/ai-studio-setup.sh --profile both && export PATH="$HOME/.local/bin:$PATH" && (bash ./install.sh --check | head -n 30)
```

Options: change `--profile both` to `web` or `android`; add `--check` (read-only audit), `--dry-run`, `--no-npm` (skip `tsc`/`tsx`/`eslint`/`taze`/`serwist`), `--no-rc`, `--with-skill`, `--jobs <N>`, or `--ref <branch|tag>`. Interactive builders (including the single-paste remote `curl` variant and optional GitHub auth) are available under **Install Builder → Google AI Studio**.

### Android `aarch64` (`antigravity-android` / Termux)

```bash
# Core + lightweight Android app development CLIs (adb, aapt2, apksigner, sqlite3, xq, jq, ktlint, bundletool, apktool, jadx, uber-apk-signer, etc.)
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --android-dev
```

- Automatically detects Android Bionic (`aarch64`), installs `python` and available Bionic-native ARM64 packages (`ripgrep`, `fd`, `tokei`, `eza`, `uv`, `sd`, `yq`, `jq`, `difftastic`, `ast-grep`, `ruff`, `hyperfine`, `bat`, `git-delta`, `android-tools`, `aapt2`, `apksigner`, `apktool`, `sqlite`, `dasel`, `lychee`, `duckdb`, plus `--full` utilities `miller`, `ouch`, `xh`, `grpcurl`, `doggo`, `miniserve`, `croc`, `gh`, `lazygit`, `gitleaks`, `git-cliff`, `duf`, `gdu`, `bottom`, `procs`, `fzf`, `zoxide`, `watchexec`, `tealdeer`, `gum`, `age`, `sops`, `hexyl`, `pastel`, `grex`, `shfmt`, `tailspin`, `oha`, `viddy`, `gping`, `glow`, `fend`) in a single `pkg` batch, and fetches static/musl ARM64 & portable JVM releases (`rtk`, `xq`, `ktlint`, `bundletool`, `apktool`, `jadx`, `uber-apk-signer`, `f2`, `fx`, `websocat`, `step`, `mkcert`, `dotenv-linter`, `shellcheck`, `qrtool`, `rip`, `tombi`, `dua`, `hk`, `opengrep`, `betterleaks`, `trivy`) in parallel without requiring `python3` to resolve release URLs.
- Symlinks installed commands into `$PREFIX/bin` (skipping existing `pkg` binaries so nothing is overwritten) so they work immediately in new non-login agent shell sessions without `export PATH=...` (pass `--no-link` to skip).
- Also creates/updates `~/.profile` and `~/.bashrc` for interactive shells (pass `--no-rc` to skip).
- Pass `--no-pkg` to skip `pkg` and fetch only static/musl ARM64 & portable JVM binaries from GitHub Releases.
- Checks executable compatibility before installing to avoid `x86_64` or `glibc`-only binaries on Bionic.
- Tools without official Linux `aarch64` prebuilts (`mdq`, `htmlq`, `ruplacer`, `jwt`, and Android-only `choose`/`kondo`) are cleanly skipped with an info note (install via `cargo install` if needed).

- Pin a release tag: `... | bash -s -- --full --ref v0.1.0`
- Also install the agent skill (`~/.agents/skills/cloud-token-tools/SKILL.md`): add `--with-skill`
- Fallback when `curl` piping is restricted:
  ```bash
  git clone --depth 1 https://github.com/kohama13135/antigravity-cloud-tools.git "$HOME/.cache/antigravity-cloud-tools"
  bash "$HOME/.cache/antigravity-cloud-tools/install.sh" --full
  ```

### Windows (Sync Custom Helpers & `ai-kit` from GitHub)

```powershell
irm https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.ps1 | iex
```

Syncs the 13 custom Python commands (`bin/*` + `ai-kit`) into `%USERPROFILE%\.local\bin` so GitHub remains the single source of truth across both Cloud Linux and local Windows.

### Modes

| Mode | Command | What it installs |
| :--- | :--- | :--- |
| **Core** (default) | `bash install.sh --core` | 13 custom commands + `uv`, `rtk`, `rg`, `fd`, `sd`, `yq`, `jq`, `xq`, `tokei`, `eza`, `mdq`, `htmlq`, `difft`, `ast-grep`, `ruff` |
| **Android Dev** | `bash install.sh --android-dev` | Core + lightweight Android app dev tools: `adb`/`fastboot`, `aapt2`, `apksigner`, `sqlite3`, `hyperfine`, `bat`, `delta`, `ktlint`, `bundletool`, `apktool`, `jadx`, `uber-apk-signer` |
| **Slim** | `bash install.sh --slim` | 13 custom commands + `rtk`, `rg`, `fd`, `tokei`, `eza` (ultra-lightweight repo search/inspect) |
| **Minimal** | `bash install.sh --minimal` | 13 custom commands + `uv`, `rtk` |
| **Full** | `bash install.sh --full` | Android Dev + `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb` + static/npm CLIs: **Ultra-Light (~0.7–4 MB)** (`hexyl`, `rip`, `dotenv-linter`, `grex`, `pastel`, `fend`, `tspin`, `qrtool`, `gping`, `tombi`, `shellcheck`, `oha`, `shfmt`, `viddy`, `glow`, `csview`, `hck`, `dysk`, `erd`, `sad`, `jaq`, `git-absorb`, `jnv`, `xcp`), **CI / Quality / API** (`biome`, `dprint`, `rumdl`, `hk`, `hurl`, `actionlint`, `zizmor`, `opengrep`, `betterleaks`, `trivy`, `typos`, `scc`, `resvg`, `oxipng`, `tsc`, `tsx`, `eslint`, `taze`, `serwist`), **File/Data** (`mlr`, `ouch`, `fx`, `choose`), **Network/API** (`xh`, `websocat`, `grpcurl`, `doggo`, `miniserve`, `croc`), **Git/Repo** (`gh`, `lazygit`, `gitleaks`, `git-cliff`, `kondo`), **Disk/System** (`dua`, `duf`, `gdu`, `btm`, `procs`), **Watch/Workflow** (`fzf`, `zoxide`, `watchexec`, `tldr`, `gum`), **Security/Crypto** (`age`/`age-keygen`, `sops`, `jwt`, `step`, `mkcert`) |
| **Selective** | `bash install.sh --only hexyl,rip,grex,pastel,fend,tspin,qrtool,tombi,shfmt,viddy` | 13 custom commands + specified binaries only |

- Uses single-request all-in-one prebuilt bundles from `bundles-latest` GitHub Release (prefers multithreaded `zstd -T0` `.tar.zst` when available, accelerates `.tar.gz` with `pigz`, fetches `SHA256SUMS.txt` in parallel, streams download + SHA256 verification + atomic batched staging commit in a single pass, and performs early idempotent skip before host probes). Add `--fast` (`--no-verify`) to stream-extract directly into `BIN_DIR`, `--cache` (or `CACHE_DIR`) to reuse SHA256-verified local bundle/manifest caches across re-runs, and `--jobs <N>` (or `JOBS=<N>`, auto 6–12) to control concurrency on fallback / `--only` / `aarch64` downloads (with async in-memory `urls.tsv` lookup, lazy `gh` auth, single-fetch primary+fallback asset matching, and prefix-local `apt-get` fast-path on Android).
- Supports `CURL_USER_AGENT`, `GITHUB_TOKEN`, `GITHUB_BASE`, `GITHUB_API_BASE`, `JOBS`, `USE_CACHE`, and `CACHE_DIR` environment variables.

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
