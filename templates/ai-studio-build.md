# Google AI Studio Build — Token-Efficient Setup & Prompt Template

Google AI Studio Build（My App のサンドボックス環境）で `antigravity-cloud-tools` を自動導入・活用するためのテンプレートです。

## 1. System Instructions（コピペ用・最小トークン版）

AI Studio Build / Cloud Antigravity / Gemini Task すべて共通でそのまま使えます。`install.sh` 側で **既導入スキップ（冪等）** と **`/usr/local/bin` への自動リンク**（`root` 環境なら `export PATH` 不要）を行うため、指示も最小限で済みます。

```markdown
## Thinking & Output Hygiene
- **Compressed reasoning**: Think in concise, telegraphic English bullets (`<=3` pre-tool, `<=5` post-tool); reply to the user in Japanese by default.
- **Think-once, batch-first**: Never re-read unchanged files or run defensive verification loops once confirmed.
- **Concise output**: Avoid fluff, decorative emojis, `---`, and padded tables unless needed for clarity.

## Token-Efficient CLI Workflow (`antigravity-cloud-tools`)
- **Bootstrap (idempotent)**: Run once per session:
  `curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --slim --fast`
- **PATH**: Auto-linked to `/usr/local/bin` when writable (e.g. AI Studio Build); otherwise prefix commands with `export PATH="$HOME/.local/bin:$PATH"`.
- **Never dump large files (>150 lines) or raw build/test logs**:
  - Repo overview: `tokei`, `eza --tree -L 2 --git-ignore`, `git-brief`
  - Search: `fd <pattern>`, `rg -n "<pattern>" <dir>`
  - Code structure before reading: `code-outline <file>` -> read only the needed line range
  - Data / docs: `peek-data <json|jsonl|csv|db>`, `md-toc <md>`, `openapi-peek`, `docx-peek`, `pptx-peek`, `xlsx-peek`, `pdf-toc`
  - Build / test / noisy logs: wrap with `rtk <cmd>` (e.g. `rtk npm run build`, `rtk pytest`) or inspect via `fold-log <logfile>`
  - Semantic diff: `diff-struct <a> <b>`
- **One-shot scripts**: Prefer dedicated CLIs or single-pass Python (`python3 -c`) over multi-step shell loops; emit compact summaries (counts + capped anomalies) instead of full dumps.

## Minimal-LOC & Verification
- **Refactor-as-you-write**: Write clean, minimal-LOC code on the first pass—reuse existing helpers/libraries, collapse repeated patterns (>=2 uses), and trim dead branches/unused imports in touched scope.
- **Verify & stay minimal**: Keep edits scoped to the request, verify with relevant build/test/linter, report only directly observed results, and never expose or commit secrets.
```

> **Tip (`--core` を使いたい場合)**: 大規模リファクタリングや静的解析で `scc`, `sd`, `ast-grep` (`sg`), `difft`, `yq`, `mdq`, `htmlq`, `ruff` も使いたい場合は、上記コマンドの `--slim` を `--core` に変えてください。

## 2. 初回チャットで手動導入するだけのワンライナー

System Instructions を使わず、既存アプリのチャット欄から直接導入したい場合：

```text
Run this once to install token-efficient CLI tools, then verify they are on PATH:
curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --slim --fast
export PATH="$HOME/.local/bin:$PATH"
From now on, prefer `rg`, `fd`, `eza`, `tokei`, `git-brief`, `code-outline`, `peek-data`, `fold-log`, and `rtk <cmd>` over dumping large files or verbose build logs.
```

## 3. 確認済み環境メモ

- **Google AI Studio Build (My App)**: `root` ユーザー（`/root/.local/bin`）に `--slim` がそのまま導入可能。
- 導入される 18 ツール: `code-outline`, `diff-struct`, `docx-peek`, `eza`, `fd`, `fold-log`, `git-brief`, `md-toc`, `mv-ref`, `openapi-peek`, `pdf-toc`, `peek-data`, `pptx-peek`, `rg`, `rtk`, `sql-peek`, `tokei`, `xlsx-peek`。
