#!/usr/bin/env bash
# Repack a legacy bin-root bundle (<tier>-linux-x86_64.tar.gz) into a
# zero-post-processing home-extractable bundle (<tier>-home-linux-x86_64.tar.gz)
# that extracts cleanly with `tar -xzf <archive> -C ~`.
#
# Layout inside <tier>-home-linux-x86_64.tar.gz:
#   .local/bin/<all CLIs + agct + portable ai_kit wrappers>
#   .local/lib/ai-kit/ai_kit/...
#   .agents/skills/cloud-token-tools/SKILL.md (when present in source bundle)
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: build-home-bundle.sh --input <legacy.tar.gz> --output <home.tar.gz> [--agct <path/to/agct>] [--sums <SHA256SUMS.txt>]
EOF
}

INPUT=""
OUTPUT=""
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGCT_BIN="${SCRIPT_DIR}/../bin/agct"
SUMS_FILE=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --input)  INPUT="${2:?missing --input}"; shift 2 ;;
    --output) OUTPUT="${2:?missing --output}"; shift 2 ;;
    --agct)   AGCT_BIN="${2:?missing --agct}"; shift 2 ;;
    --sums)   SUMS_FILE="${2:?missing --sums}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown arg: $1" >&2; usage >&2; exit 2 ;;
  esac
done

[ -n "$INPUT" ] && [ -f "$INPUT" ] || { echo "ERROR: --input archive not found: $INPUT" >&2; exit 1; }
[ -n "$OUTPUT" ] || { echo "ERROR: --output is required" >&2; exit 1; }
[ -f "$AGCT_BIN" ] || { echo "ERROR: agct binary not found: $AGCT_BIN" >&2; exit 1; }

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

STAGE="${WORK_DIR}/stage"
BIN_STAGE="${STAGE}/.local/bin"
LIB_STAGE="${STAGE}/.local/lib/ai-kit"
SKILL_STAGE="${STAGE}/.agents/skills/cloud-token-tools"
mkdir -p "$BIN_STAGE" "$LIB_STAGE"

tar -xzf "$INPUT" -C "$BIN_STAGE"

if [ -d "${BIN_STAGE}/.bundle-meta" ]; then
  if [ -d "${BIN_STAGE}/.bundle-meta/ai_kit" ]; then
    rm -rf "${LIB_STAGE}/ai_kit"
    mv "${BIN_STAGE}/.bundle-meta/ai_kit" "${LIB_STAGE}/ai_kit"
  fi
  if [ -f "${BIN_STAGE}/.bundle-meta/SKILL.md" ]; then
    mkdir -p "$SKILL_STAGE"
    mv "${BIN_STAGE}/.bundle-meta/SKILL.md" "${SKILL_STAGE}/SKILL.md"
  fi
  rm -rf "${BIN_STAGE}/.bundle-meta"
fi

# Ensure ai_kit wrappers resolve relative to BIN_DIR (../lib/ai-kit) and ~/.local/lib/ai-kit
if [ -d "${LIB_STAGE}/ai_kit" ]; then
  for entry in "peek-data:peek_data" "diff-struct:diff_struct" "fold-log:fold_log"; do
    cmd="${entry%%:*}"
    mod="${entry##*:}"
    if [ -f "${BIN_STAGE}/${cmd}" ] && ! grep -q 'os.path.dirname(os.path.realpath(__file__))' "${BIN_STAGE}/${cmd}" 2>/dev/null; then
      cat > "${BIN_STAGE}/${cmd}" <<'PYEOF'
#!/usr/bin/env python3
import os, sys
_here = os.path.dirname(os.path.realpath(__file__))
for _cand in (os.path.join(_here, "..", "lib", "ai-kit"), os.path.expanduser("~/.local/lib/ai-kit"), os.path.join(_here, ".bundle-meta")):
    if os.path.isdir(_cand):
        sys.path.insert(0, os.path.normpath(_cand))
        break
PYEOF
      printf 'from ai_kit.%s import main\nraise SystemExit(main())\n' "$mod" >> "${BIN_STAGE}/${cmd}"
      chmod +x "${BIN_STAGE}/${cmd}"
    fi
  done
fi

# Bundle agct companion CLI into .local/bin/agct
cp "$AGCT_BIN" "${BIN_STAGE}/agct"
chmod +x "${BIN_STAGE}/agct"

# Remove empty lib dir if source bundle had no ai_kit
rmdir "$LIB_STAGE" 2>/dev/null || true

mkdir -p "$(dirname "$OUTPUT")"
TOP_DIRS=(".local")
[ -d "${STAGE}/.agents" ] && TOP_DIRS+=(".agents")

tar -czf "$OUTPUT" -C "$STAGE" "${TOP_DIRS[@]}"

if [ -n "$SUMS_FILE" ]; then
  OUT_NAME="$(basename "$OUTPUT")"
  SHA="$(sha256sum "$OUTPUT" | awk '{print $1}')"
  mkdir -p "$(dirname "$SUMS_FILE")"
  touch "$SUMS_FILE"
  awk -v f="$OUT_NAME" '$2 != f && $2 != ("*" f)' "$SUMS_FILE" > "${WORK_DIR}/sums.tmp"
  printf '%s  %s\n' "$SHA" "$OUT_NAME" >> "${WORK_DIR}/sums.tmp"
  mv "${WORK_DIR}/sums.tmp" "$SUMS_FILE"
fi
