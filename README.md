# antigravity-cloud-tools

Token-efficient CLI toolkit designed for ephemeral Linux `x86_64` cloud VMs (**Cloud Antigravity** Ubuntu 24.04 and **Gemini Task** Debian 12).
Zero compilation — installs custom Python helpers and prebuilt Linux `x86_64` binaries into `~/.local/bin` in a few seconds (2-3s via prebuilt GitHub Release bundles).

## Quick Start

```bash
git clone --depth 1 https://github.com/kohama13135/antigravity-cloud-tools.git /tmp/antigravity-cloud-tools
bash /tmp/antigravity-cloud-tools/install.sh --core
export PATH="$HOME/.local/bin:$PATH"
```

### Modes

| Mode | Command | What it installs |
| :--- | :--- | :--- |
| **Core** (default) | `bash install.sh --core` | 13 custom commands + `uv`, `rtk`, `rg`, `fd`, `sd`, `yq`, `tokei`, `eza`, `mdq`, `htmlq`, `difft`, `ast-grep` (`sg`), `ruff` |
| **Minimal** | `bash install.sh --minimal` | 13 custom commands + `uv`, `rtk` |
| **Full** | `bash install.sh --full` | Core + `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb` |
| **Selective** | `bash install.sh --only rg,fd,duckdb` | 13 custom commands + specified binaries only |

- Uses single-request prebuilt bundles from `bundles-latest` GitHub Release (built and smoke-tested weekly on Ubuntu 24.04 & Debian 12 via GitHub Actions), falling back automatically to parallel upstream downloads.
- Supports `CURL_USER_AGENT` and `GITHUB_TOKEN` environment variables.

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

See [skills/cloud-token-tools/SKILL.md](skills/cloud-token-tools/SKILL.md) for the ready-to-use Cloud Antigravity & Gemini Task skill definition.
