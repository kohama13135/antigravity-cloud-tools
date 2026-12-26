#!/usr/bin/env bash
# Repack a legacy bin-root bundle (<tier>-linux-x86_64.tar.gz) into
# zero-post-processing home-extractable bundles:
#   - <tier>-home-linux-x86_64.tar.gz  (extracts with `tar -xzf <archive> -C ~`)
#   - <tier>-home-linux-x86_64.tar.zst (optional via --output-zst; `tar --zstd -xf <archive> -C ~`)
#   - <tier>.tgz                       (optional short alias via --alias)
#
# Layout inside home bundles:
#   .local/bin/<all CLIs + agct + portable ai_kit wrappers>
#   .local/lib/ai-kit/ai_kit/...
#   .agents/skills/cloud-token-tools/SKILL.md (when present in source bundle)
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: build-home-bundle.sh --input <legacy.tar.gz> --output <home.tar.gz> [--output-zst <home.tar.zst>] [--alias <short.tgz>] [--agct <path/to/agct>] [--sums <SHA256SUMS.txt>]
EOF
}

INPUT=""
OUTPUT=""
OUTPUT_ZST=""
ALIAS_OUT=""
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGCT_BIN="${SCRIPT_DIR}/../bin/agct"
SUMS_FILE=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --input)      INPUT="${2:?missing --input}"; shift 2 ;;
    --output)     OUTPUT="${2:?missing --output}"; shift 2 ;;
    --output-zst) OUTPUT_ZST="${2:?missing --output-zst}"; shift 2 ;;
    --alias)      ALIAS_OUT="${2:?missing --alias}"; shift 2 ;;
    --agct)       AGCT_BIN="${2:?missing --agct}"; shift 2 ;;
    --sums)       SUMS_FILE="${2:?missing --sums}"; shift 2 ;;
    -h|--help)    usage; exit 0 ;;
    *) echo "Unknown arg: $1" >&2; usage >&2; exit 2 ;;
  esac
done

[ -n "$INPUT" ] && [ -f "$INPUT" ] || { echo "ERROR: --input archive not found: $INPUT" >&2; exit 1; }
[ -n "$OUTPUT" ] || { echo "ERROR: --output is required" >&2; exit 1; }
[ -f "$AGCT_BIN" ] || { echo "ERROR: agct binary not found: $AGCT_BIN" >&2; exit 1; }
if [ -n "$OUTPUT_ZST" ] && ! command -v zstd >/dev/null 2>&1; then
  echo "ERROR: --output-zst requested but zstd is not installed." >&2
  exit 1
fi

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

STAGE="${WORK_DIR}/stage"
BIN_STAGE="${STAGE}/.local/bin"
LIB_STAGE="${STAGE}/.local/lib/ai-kit"
SKILL_STAGE="${STAGE}/.agents/skills/cloud-token-tools"
mkdir -p "$BIN_STAGE" "$LIB_STAGE"

tar -xzf "$INPUT" -C "$BIN_STAGE"

# Reuse agct finalize as single source of truth for .bundle-meta extraction and portable ai_kit wrappers
python3 "$AGCT_BIN" finalize \
  --bin-dir "$BIN_STAGE" \
  --lib-dir "$LIB_STAGE" \
  --skill-dir "$SKILL_STAGE" \
  --with-skill >/dev/null

# Bundle agct companion CLI into .local/bin/agct
cp "$AGCT_BIN" "${BIN_STAGE}/agct"
chmod +x "${BIN_STAGE}/agct"

# Remove empty lib dir if source bundle had no ai_kit
rmdir "$LIB_STAGE" 2>/dev/null || true

TOP_DIRS=(".local")
[ -d "${STAGE}/.agents" ] && TOP_DIRS+=(".agents")

mkdir -p "$(dirname "$OUTPUT")"
tar -czf "$OUTPUT" -C "$STAGE" "${TOP_DIRS[@]}"

if [ -n "$OUTPUT_ZST" ]; then
  mkdir -p "$(dirname "$OUTPUT_ZST")"
  tar -cf - -C "$STAGE" "${TOP_DIRS[@]}" | zstd -T0 -19 -q -f -o "$OUTPUT_ZST"
fi

if [ -n "$ALIAS_OUT" ] && [ "$ALIAS_OUT" != "$OUTPUT" ]; then
  mkdir -p "$(dirname "$ALIAS_OUT")"
  cp "$OUTPUT" "$ALIAS_OUT"
fi

record_sha256() {
  local file="$1" sums="$2" name sha
  name="$(basename "$file")"
  sha="$(sha256sum "$file" | awk '{print $1}')"
  mkdir -p "$(dirname "$sums")"
  touch "$sums"
  awk -v f="$name" '$2 != f && $2 != ("*" f)' "$sums" > "${WORK_DIR}/sums.tmp"
  printf '%s  %s\n' "$sha" "$name" >> "${WORK_DIR}/sums.tmp"
  mv "${WORK_DIR}/sums.tmp" "$sums"
}

if [ -n "$SUMS_FILE" ]; then
  record_sha256 "$OUTPUT" "$SUMS_FILE"
  if [ -n "$OUTPUT_ZST" ]; then
    record_sha256 "$OUTPUT_ZST" "$SUMS_FILE"
  fi
  if [ -n "$ALIAS_OUT" ]; then
    record_sha256 "$ALIAS_OUT" "$SUMS_FILE"
  fi
fi
