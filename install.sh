#!/usr/bin/env bash
set -euo pipefail

# Antigravity Cloud Tools fast installer (Ubuntu 24.04 / Linux x86_64)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --minimal
#   curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --full

REPO="kohama13135/antigravity-cloud-tools"
BRANCH="main"
BIN_DIR="${HOME}/.local/bin"
LIB_DIR="${HOME}/.local/lib/ai-kit"
MODE="core"

for arg in "$@"; do
  case "$arg" in
    --minimal) MODE="minimal" ;;
    --full)    MODE="full" ;;
    --core)    MODE="core" ;;
    -h|--help)
      echo "Usage: install.sh [--minimal | --core | --full]"
      exit 0
      ;;
  esac
done

mkdir -p "$BIN_DIR" "$LIB_DIR"
export PATH="${BIN_DIR}:${PATH}"

# Ensure ~/.local/bin is on PATH for future shells
for rc in "${HOME}/.bashrc" "${HOME}/.profile"; do
  if [ -f "$rc" ] && ! grep -q 'HOME/.local/bin' "$rc"; then
    echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$rc"
  fi
done

# Locate repo root (local clone or fetch tarball when piped)
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  CANDIDATE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [ -d "${CANDIDATE}/bin" ] && [ -d "${CANDIDATE}/packages/ai-kit" ]; then
    SCRIPT_DIR="$CANDIDATE"
  fi
fi

if [ -z "$SCRIPT_DIR" ]; then
  curl -fsSL "https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz" | tar -xz -C "$TMP_DIR"
  SCRIPT_DIR="${TMP_DIR}/antigravity-cloud-tools-${BRANCH}"
fi

# 1. Install custom Python helpers (6 scripts)
for f in "${SCRIPT_DIR}/bin/"*; do
  name="$(basename "$f")"
  cp "$f" "${BIN_DIR}/${name}"
  chmod +x "${BIN_DIR}/${name}"
done

# 2. Install ai-kit (peek-data, diff-struct, fold-log) with zero build overhead
rm -rf "${LIB_DIR}/ai_kit"
cp -r "${SCRIPT_DIR}/packages/ai-kit/src/ai_kit" "${LIB_DIR}/ai_kit"
for entry in "peek-data:peek_data" "diff-struct:diff_struct" "fold-log:fold_log"; do
  cmd="${entry%%:*}"
  mod="${entry##*:}"
  cat > "${BIN_DIR}/${cmd}" <<EOF
#!/usr/bin/env python3
import sys
sys.path.insert(0, "${LIB_DIR}")
from ai_kit.${mod} import main
raise SystemExit(main())
EOF
  chmod +x "${BIN_DIR}/${cmd}"
done

# Helper: resolve latest GitHub release asset URL matching regex (uses gh api if available to avoid rate limits)
gh_latest_url() {
  local repo="$1" pattern="$2" json=""
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    json="$(gh api "repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -z "$json" ]; then
    json="$(curl -fsSL "https://api.github.com/repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  [ -n "$json" ] || return 1
  printf '%s' "$json" | python3 -c "
import json, re, sys
data = json.load(sys.stdin)
pat = re.compile(sys.argv[1])
for a in data.get('assets', []):
    u = a.get('browser_download_url', '')
    if pat.search(a.get('name', '')):
        print(u)
        sys.exit(0)
sys.exit(1)
" "$pattern"
}

# Helper: download and extract a single binary from tar.gz / zip / raw
install_bin() {
  local cmd="$1" source="$2" pattern="${3:-}" bin_name="${4:-$1}"
  if command -v "$cmd" >/dev/null 2>&1; then
    return 0
  fi
  local url work
  case "$source" in
    https://*|http://*)
      url="$source"
      ;;
    *)
      url="$(gh_latest_url "$source" "$pattern")" || { echo "WARN: failed to resolve ${cmd} (${source})" >&2; return 0; }
      ;;
  esac
  work="${TMP_DIR}/dl_${cmd}"
  mkdir -p "$work"
  case "$url" in
    *.tar.gz|*.tgz)
      curl -fsSL "$url" | tar -xz -C "$work"
      ;;
    *.tar.xz)
      curl -fsSL "$url" | tar -xJ -C "$work"
      ;;
    *.zip)
      curl -fsSL "$url" -o "${work}/pkg.zip"
      python3 -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "${work}/pkg.zip" "$work"
      ;;
    *)
      curl -fsSL "$url" -o "${work}/${bin_name}"
      ;;
  esac
  local found
  found="$(find "$work" -type f -name "$bin_name" | head -n 1)"
  if [ -n "$found" ]; then
    cp "$found" "${BIN_DIR}/${cmd}"
    chmod +x "${BIN_DIR}/${cmd}"
  else
    echo "WARN: binary ${bin_name} not found in archive for ${cmd}" >&2
  fi
}

# 3. Install prebuilt Linux x86_64 binaries in parallel (zero compilation)
PIDS=()
spawn() { "$@" & PIDS+=($!); }

# Minimal tier: uv + rtk
spawn install_bin uv       "astral-sh/uv"          'uv-x86_64-unknown-linux-musl\.tar\.gz$'
spawn install_bin rtk      "rtk-ai/rtk"            'rtk-x86_64-unknown-linux-musl\.tar\.gz$'

if [ "$MODE" = "core" ] || [ "$MODE" = "full" ]; then
  spawn install_bin fd       "sharkdp/fd"            'fd-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn install_bin sd       "chmln/sd"              'sd-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn install_bin yq       "mikefarah/yq"          'yq_linux_amd64$'                                  "yq"
  spawn install_bin tokei    "https://github.com/XAMPPRocky/tokei/releases/download/v12.1.2/tokei-x86_64-unknown-linux-musl.tar.gz"
  spawn install_bin eza      "eza-community/eza"     'eza_x86_64-unknown-linux-musl\.tar\.gz$'
  spawn install_bin mdq      "yshavit/mdq"           'mdq-linux-x64-musl\.tar\.gz$'
  spawn install_bin htmlq    "mgdm/htmlq"            'htmlq-x86_64-linux\.tar\.gz$'
  spawn install_bin difft    "Wilfred/difftastic"    'difft-.*x86_64-unknown-linux-musl\.tar\.gz$'
  spawn install_bin ast-grep "ast-grep/ast-grep"     'app-x86_64-unknown-linux-gnu\.zip$'               "ast-grep"
  spawn install_bin ruff     "astral-sh/ruff"        'ruff-x86_64-unknown-linux-musl\.tar\.gz$'
fi

if [ "$MODE" = "full" ]; then
  spawn install_bin dasel    "TomWright/dasel"       'dasel_linux_amd64$'                               "dasel"
  spawn install_bin ruplacer "your-tools/ruplacer"   'ruplacer-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn install_bin f2       "ayoisaiah/f2"          'f2_.*_linux_amd64\.tar\.gz$'
  spawn install_bin lychee   "lycheeverse/lychee"    'lychee-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn install_bin duckdb   "duckdb/duckdb"         'duckdb_cli-linux-amd64\.zip$'                     "duckdb"
fi

for pid in "${PIDS[@]}"; do
  wait "$pid" || true
done

# Convenience alias: sg -> ast-grep if available
if [ -x "${BIN_DIR}/ast-grep" ] && [ ! -e "${BIN_DIR}/sg" ]; then
  ln -sf "${BIN_DIR}/ast-grep" "${BIN_DIR}/sg"
fi

echo "antigravity-cloud-tools (${MODE}) installed to ${BIN_DIR}"
ls -1 "${BIN_DIR}" | tr '\n' ' '; echo
