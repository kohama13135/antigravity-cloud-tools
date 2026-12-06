# antigravity-cloud-tools

[![CI](https://github.com/kohama13135/antigravity-cloud-tools/actions/workflows/ci.yml/badge.svg)](https://github.com/kohama13135/antigravity-cloud-tools/actions/workflows/ci.yml)

Token-efficient CLI toolkit designed for **Cloud Antigravity** ephemeral Linux VMs (Ubuntu 24.04 / `x86_64`).
Zero compilation — installs custom Python helpers and prebuilt Linux `x86_64` binaries into `~/.local/bin` in a few seconds.

## Quick Start

```bash
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash
export PATH="$HOME/.local/bin:$PATH"
```

### Modes

| Mode | Command | What it installs |
| :--- | :--- | :--- |
| **Core** (default) | `... \| bash` | 9 custom commands + `uv`, `rtk`, `fd`, `sd`, `yq`, `tokei`, `eza`, `mdq`, `htmlq`, `difft`, `ast-grep` (`sg`), `ruff` |
| **Minimal** | `... \| bash -s -- --minimal` | 9 custom commands + `uv`, `rtk` |
| **Full** | `... \| bash -s -- --full` | Core + `dasel`, `ruplacer`, `f2`, `lychee`, `duckdb` |

## Included Custom Tools

- **`ai-kit`** (`packages/ai-kit`):
  - `peek-data`: Compact schema, counts, and 1-row sample for JSON / JSONL / CSV / SQLite
  - `diff-struct`: Semantic diff for JSON / CSV
  - `fold-log`: Deduplicate noisy logs and stack traces
- **`bin/` helpers**:
  - `md-toc`: Markdown heading outline with line numbers
  - `mv-ref`: Move files/dirs and automatically rewrite relative Markdown links
  - `sql-peek`: SQLite schema, row counts, and sample rows
  - `openapi-peek`: Compact OpenAPI endpoint summary (auto-installs `pyyaml` on first use)
  - `pdf-toc`: PDF outline / page count (auto-installs `pymupdf` on first use)
  - `xlsx-peek`: Excel sheet names, headers, and row counts (auto-installs `openpyxl` on first use)

## Custom Skill for Cloud Antigravity

See [`skills/cloud-token-tools/SKILL.md`](skills/cloud-token-tools/SKILL.md) for the ready-to-use Antigravity skill definition.

## Development

```bash
# Run tests
(cd packages/ai-kit && uv run --group dev pytest -q)
uvx --with pytest pytest -q tests/

# Lint
uvx ruff check packages/ai-kit tests bin/*
shellcheck install.sh
```

## License

[MIT](LICENSE)
