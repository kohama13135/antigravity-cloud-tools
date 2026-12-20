#!/usr/bin/env bash
set -euo pipefail

# Antigravity Cloud & Android ARM64 (antigravity-android / Termux) fast installer
# Supports:
#   - Linux x86_64 (Cloud Antigravity / Gemini Task / AI Studio) via prebuilt bundles
#   - Linux aarch64 (glibc/musl) via static/musl/gnu GitHub releases (no Python required to resolve URLs)
#   - Android aarch64 Bionic (Yhoanes/antigravity-android / com.agy / Termux) via pkg + static/musl releases
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
#   bash install.sh [--minimal | --slim | --ai-studio | --core | --full] [--fast | --no-verify | --verify] [--no-bundle] [--no-pkg] [--force] [--with-skill] [--no-rc] [--ref <branch|tag>]
#   bash install.sh --only rg,fd,duckdb
#   bash install.sh --check
# Optional env vars:
#   BIN_DIR          Target bin directory (auto-detected if unset: prefers writable PATH */.local/bin)
#   LIB_DIR          Target ai-kit lib directory (default: <parent-of-BIN_DIR>/lib/ai-kit)
#   SKILL_DIR        Target skill directory for --with-skill (default: $HOME/.agents/skills/cloud-token-tools)
#   REF              Git branch or tag to fetch (default: main)
#   BUNDLE_TAG       GitHub Release tag for prebuilt bundles (default: bundles-latest)
#   CURL_USER_AGENT  Custom User-Agent header for all HTTP requests
#   GITHUB_TOKEN     Optional token to avoid GitHub API rate limits
#   NO_RC            Set to 1 to skip editing shell startup files
#   NO_PKG           Set to 1 to skip Termux/Android pkg installs
#   NO_LINK          Set to 1 to skip symlinking commands into Android $PREFIX/bin

REPO="kohama13135/antigravity-cloud-tools"
REF="${REF:-main}"
BUNDLE_TAG="${BUNDLE_TAG:-bundles-latest}"
SKILL_DIR="${SKILL_DIR:-${HOME}/.agents/skills/cloud-token-tools}"
NO_RC="${NO_RC:-0}"
NO_PKG="${NO_PKG:-0}"
NO_LINK="${NO_LINK:-0}"
ORIG_PATH="${PATH}"
MODE="core"
USE_BUNDLE=1
NO_VERIFY=0
VERIFY_EXPLICIT=0
FORCE=0
CHECK_ONLY=0
WITH_SKILL=0
ONLY_TOOLS=""
ONLY_SET=0
START_SEC=$SECONDS

while [ $# -gt 0 ]; do
  case "$1" in
    --minimal)    MODE="minimal" ;;
    --slim)       MODE="slim" ;;
    --ai-studio|--web)
      MODE="slim"
      if [ "$VERIFY_EXPLICIT" -eq 0 ]; then
        NO_VERIFY=1
      fi
      ;;
    --core)       MODE="core" ;;
    --full)       MODE="full" ;;
    --fast|--no-verify) NO_VERIFY=1 ;;
    --verify)
      NO_VERIFY=0
      VERIFY_EXPLICIT=1
      ;;
    --no-bundle)  USE_BUNDLE=0 ;;
    --no-pkg)     NO_PKG=1 ;;
    --no-link)    NO_LINK=1 ;;
    --force)      FORCE=1 ;;
    --check)      CHECK_ONLY=1 ;;
    --with-skill) WITH_SKILL=1 ;;
    --no-rc)      NO_RC=1 ;;
    --ref)
      shift
      REF="${1:-main}"
      ;;
    --ref=*)
      REF="${1#*=}"
      ;;
    --only)
      shift
      ONLY_TOOLS="${1:-}"
      ONLY_SET=1
      USE_BUNDLE=0
      ;;
    --only=*)
      ONLY_TOOLS="${1#*=}"
      ONLY_SET=1
      USE_BUNDLE=0
      ;;
    -h|--help)
      echo "Usage: install.sh [--minimal | --slim | --ai-studio | --core | --full] [--fast | --no-verify | --verify] [--no-bundle] [--no-pkg] [--no-link] [--force] [--with-skill] [--no-rc] [--ref <branch|tag>] [--only tool1,tool2] [--check]"
      exit 0
      ;;
    *)
      echo "WARN: ignoring unknown option: $1" >&2
      ;;
  esac
  shift
done

# Normalize architecture and detect Android Bionic / Termux / antigravity-android (com.agy)
RAW_ARCH="$(uname -m)"
case "$RAW_ARCH" in
  x86_64|amd64)  ARCH_NORM="x86_64" ;;
  aarch64|arm64) ARCH_NORM="aarch64" ;;
  *)             ARCH_NORM="$RAW_ARCH" ;;
esac

IS_ANDROID=0
case "$(uname -o 2>/dev/null || true)" in
  *Android*) IS_ANDROID=1 ;;
esac
if [ "$IS_ANDROID" -eq 0 ]; then
  if [ -n "${ANDROID_ROOT:-}" ] || [ -n "${TERMUX_VERSION:-}" ]; then
    IS_ANDROID=1
  elif [ -f /system/build.prop ]; then
    case "${HOME}:${PATH}" in
      */com.agy/*|*/com.termux/*|*/data/user/*|*/data/data/*) IS_ANDROID=1 ;;
    esac
  else
    case "${HOME}" in
      /data/user/*/com.agy*|/data/data/com.agy*|/data/data/com.termux*|/data/user/*/com.termux*) IS_ANDROID=1 ;;
    esac
  fi
fi

# Detect Termux-style `pkg` only on Android (avoid matching FreeBSD's `pkg`)
HAS_PKG=0
if [ "$IS_ANDROID" -eq 1 ] && command -v pkg >/dev/null 2>&1; then
  HAS_PKG=1
fi

PLATFORM_LABEL="linux-${ARCH_NORM}"
if [ "$IS_ANDROID" -eq 1 ]; then
  PLATFORM_LABEL="android-${ARCH_NORM}"
fi

check_python() {
  if command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="$(command -v python3)"
    HAS_PYTHON=1
  elif command -v python >/dev/null 2>&1 && python -c 'import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)' >/dev/null 2>&1; then
    PYTHON_BIN="$(command -v python)"
    HAS_PYTHON=1
  else
    PYTHON_BIN=""
    HAS_PYTHON=0
  fi
}

HAS_PYTHON=0
PYTHON_BIN=""
check_python

is_on_path() {
  case ":${PATH}:" in
    *":${1}:"*) return 0 ;;
    *)          return 1 ;;
  esac
}

is_writable_or_creatable() {
  local dir="$1"
  if [ -d "$dir" ]; then
    [ -w "$dir" ]
    return $?
  fi
  local parent
  parent="$(dirname "$dir")"
  while [ "$parent" != "/" ] && [ ! -e "$parent" ]; do
    parent="$(dirname "$parent")"
  done
  [ -d "$parent" ] && [ -w "$parent" ]
}

resolve_bin_dir() {
  # 1. Explicit env override always wins
  if [ -n "${BIN_DIR:-}" ]; then
    printf '%s\n' "${BIN_DIR%/}"
    return 0
  fi

  # 2. If $HOME/.local/bin is already on PATH and writable, prefer it
  local home_bin="${HOME}/.local/bin"
  if is_on_path "$home_bin" && is_writable_or_creatable "$home_bin"; then
    printf '%s\n' "$home_bin"
    return 0
  fi

  # 3. AI Studio / container compatibility: HOME may be /root while PATH has /home/appuser/.local/bin
  local entry
  local -a path_entries=()
  IFS=':' read -r -a path_entries <<< "$PATH"
  for entry in "${path_entries[@]}"; do
    case "$entry" in
      */.local/bin)
        if is_writable_or_creatable "$entry"; then
          printf '%s\n' "${entry%/}"
          return 0
        fi
        ;;
    esac
  done

  # 4. Fallback to $HOME/.local/bin
  printf '%s\n' "$home_bin"
}

BIN_DIR="$(resolve_bin_dir)"
BIN_PREFIX="$(dirname "$BIN_DIR")"
LIB_DIR="${LIB_DIR:-${BIN_PREFIX}/lib/ai-kit}"

# Guard against wrong-architecture or glibc-on-Bionic unrunnable binaries (exit 126/127)
bin_exec_ok() {
  local bin="$1" rc=0
  [ -x "$bin" ] || return 1
  "$bin" --version >/dev/null 2>&1 || rc=$?
  [ "$rc" -ne 126 ] && [ "$rc" -ne 127 ]
}

# Keep existing ai-kit wrapper lookup strictly portable relative to BIN_DIR
write_ai_kit_wrappers() {
  local entry cmd mod
  for entry in "peek-data:peek_data" "diff-struct:diff_struct" "fold-log:fold_log"; do
    cmd="${entry%%:*}"
    mod="${entry##*:}"
    cat > "${BIN_DIR}/${cmd}" <<'EOF'
#!/usr/bin/env python3
import os, sys
_here = os.path.dirname(os.path.realpath(__file__))
for _cand in (os.path.join(_here, "..", "lib", "ai-kit"), os.path.expanduser("~/.local/lib/ai-kit")):
    if os.path.isdir(_cand):
        sys.path.insert(0, os.path.normpath(_cand))
        break
EOF
    printf 'from ai_kit.%s import main\nraise SystemExit(main())\n' "$mod" >> "${BIN_DIR}/${cmd}"
    chmod +x "${BIN_DIR}/${cmd}"
  done
}

# Map CLI command name -> Termux pkg name (empty when not reliably in official main repo)
termux_pkg_for() {
  case "$1" in
    rg)       echo "ripgrep" ;;
    fd)       echo "fd" ;;
    tokei)    echo "tokei" ;;
    eza)      echo "eza" ;;
    uv)       echo "uv" ;;
    sd)       echo "sd" ;;
    yq)       echo "yq" ;;
    difft)    echo "difftastic" ;;
    ast-grep) echo "ast-grep" ;;
    ruff)     echo "ruff" ;;
    dasel)    echo "dasel" ;;
    lychee)   echo "lychee" ;;
    duckdb)   echo "duckdb" ;;
    *)        echo "" ;;
  esac
}

mode_rank() {
  case "$1" in
    minimal) echo 1 ;;
    slim)    echo 2 ;;
    core)    echo 3 ;;
    full)    echo 4 ;;
    *)       echo 0 ;;
  esac
}

should_install() {
  local cmd="$1" tier="$2"
  if [ "$ONLY_SET" -eq 1 ]; then
    case ",${ONLY_TOOLS}," in
      *",${cmd},"*) return 0 ;;
      *) return 1 ;;
    esac
  fi
  case "$MODE:$tier" in
    minimal:minimal) return 0 ;;
    slim:slim) return 0 ;;
    core:minimal|core:slim|core:core) return 0 ;;
    full:*) return 0 ;;
    *) return 1 ;;
  esac
}

RC_FILES_READY=()
update_shell_profiles() {
  [ "$NO_RC" -eq 0 ] || return 0
  [ "$BIN_DIR" = "${HOME}/.local/bin" ] || return 0

  local rc
  for rc in "${HOME}/.bashrc" "${HOME}/.bash_profile" "${HOME}/.profile" "${HOME}/.zshrc"; do
    if [ -f "$rc" ] && [ -w "$rc" ]; then
      if ! grep -q 'HOME/.local/bin' "$rc"; then
        # shellcheck disable=SC2016
        printf '\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$rc"
      fi
      RC_FILES_READY+=("${rc/#$HOME/\~}")
    fi
  done

  # On Android (antigravity-android / Termux), ensure both ~/.profile (login) and ~/.bashrc (interactive) exist
  if [ "$IS_ANDROID" -eq 1 ] && [ -d "$HOME" ] && [ -w "$HOME" ]; then
    for rc in "${HOME}/.profile" "${HOME}/.bashrc"; do
      if [ ! -e "$rc" ]; then
        # shellcheck disable=SC2016
        printf 'export PATH="$HOME/.local/bin:$PATH"\n' >> "$rc"
        RC_FILES_READY+=("${rc/#$HOME/\~}")
      fi
    done
  fi
}

find_persisted_rc_files() {
  local rc found=()
  for rc in "${HOME}/.bashrc" "${HOME}/.bash_profile" "${HOME}/.profile" "${HOME}/.zshrc"; do
    if [ -f "$rc" ] && grep -q 'HOME/.local/bin' "$rc" 2>/dev/null; then
      found+=("${rc/#$HOME/\~}")
    fi
  done
  if [ "${#found[@]}" -gt 0 ]; then
    printf '%s\n' "${found[*]}"
  fi
}

is_on_orig_path() {
  case ":${ORIG_PATH}:" in
    *":${1}:"*) return 0 ;;
    *)          return 1 ;;
  esac
}

# On Android (antigravity-android / Termux), locate writable $PREFIX/bin already on default PATH
resolve_android_link_dir() {
  [ "$IS_ANDROID" -eq 1 ] || return 1
  [ "$NO_LINK" -eq 0 ] || return 1
  local cand
  for cand in "${PREFIX:-}/bin" "${HOME}/usr/bin"; do
    [ -n "$cand" ] || continue
    cand="${cand%/}"
    [ "$cand" != "/bin" ] || continue
    [ "$cand" != "$BIN_DIR" ] || continue
    if [ -d "$cand" ] && [ -w "$cand" ] && is_on_orig_path "$cand"; then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

LINK_BIN_DIR=""
LINKED_COUNT=0
link_into_prefix_bin() {
  LINKED_COUNT=0
  LINK_BIN_DIR="$(resolve_android_link_dir || true)"
  [ -n "$LINK_BIN_DIR" ] || return 0
  local src name target
  for src in "${BIN_DIR}"/*; do
    [ -e "$src" ] || continue
    [ -x "$src" ] || continue
    name="$(basename "$src")"
    target="${LINK_BIN_DIR}/${name}"
    if [ ! -e "$target" ] && [ ! -L "$target" ]; then
      if ln -s "$src" "$target" 2>/dev/null; then
        LINKED_COUNT=$((LINKED_COUNT + 1))
      fi
    elif [ -L "$target" ] && [ "$(readlink "$target" 2>/dev/null || true)" = "$src" ]; then
      LINKED_COUNT=$((LINKED_COUNT + 1))
    fi
  done
}

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo "PLATFORM=${PLATFORM_LABEL}"
  echo "BIN_DIR=${BIN_DIR}"
  echo "LIB_DIR=${LIB_DIR}"
  echo "PYTHON=$([ "$HAS_PYTHON" -eq 1 ] && echo "$PYTHON_BIN" || echo "missing")"
  echo "PKG=$([ "$HAS_PKG" -eq 1 ] && echo "available" || echo "unavailable")"
  CHECK_LINK_DIR="$(resolve_android_link_dir || true)"
  if [ -n "$CHECK_LINK_DIR" ]; then
    echo "LINK_BIN_DIR=${CHECK_LINK_DIR}"
  fi
  if is_on_orig_path "$BIN_DIR"; then
    echo "PATH_STATUS=ok"
  elif [ -n "$CHECK_LINK_DIR" ] && [ -L "${CHECK_LINK_DIR}/peek-data" ]; then
    echo "PATH_STATUS=ok (symlinked into ${CHECK_LINK_DIR})"
  else
    PERSISTED_RC="$(find_persisted_rc_files || true)"
    if [ -n "$PERSISTED_RC" ]; then
      echo "PATH_STATUS=persisted in ${PERSISTED_RC} (current session: export PATH=\"${BIN_DIR}:\$PATH\")"
    else
      echo "PATH_STATUS=missing (run: export PATH=\"${BIN_DIR}:\$PATH\")"
    fi
  fi
  if [ -f "${BIN_DIR}/.installed-mode" ]; then
    echo "INSTALLED_MODE=$(tr -d '[:space:]' < "${BIN_DIR}/.installed-mode")"
  fi
  export PATH="${BIN_DIR}:${PATH}"
  for c in peek-data diff-struct fold-log code-outline docx-peek git-brief md-toc mv-ref openapi-peek pdf-toc pptx-peek sql-peek xlsx-peek uv rtk rg fd sd yq tokei eza mdq htmlq difft ast-grep sg ruff dasel ruplacer f2 lychee duckdb; do
    if loc="$(command -v "$c" 2>/dev/null)"; then
      printf "OK\t%-14s\t%s\n" "$c" "$loc"
    else
      printf "MISS\t%-14s\t-\n" "$c"
    fi
  done
  exit 0
fi

# Pre-flight checks
for req in curl tar; do
  if ! command -v "$req" >/dev/null 2>&1; then
    echo "ERROR: required command '${req}' is not installed." >&2
    exit 1
  fi
done

if [ "$USE_BUNDLE" -eq 1 ]; then
  if [ "$IS_ANDROID" -eq 1 ]; then
    echo "INFO: detected ${PLATFORM_LABEL} (Bionic); using native pkg + static/musl ARM64 path." >&2
    USE_BUNDLE=0
  elif [ "$ARCH_NORM" != "x86_64" ]; then
    echo "INFO: prebuilt bundles require Linux x86_64 (detected ${PLATFORM_LABEL}); using upstream ${ARCH_NORM} downloads." >&2
    USE_BUNDLE=0
  fi
fi

# Idempotent fast-skip if target tier is already installed
if [ "$FORCE" -eq 0 ] && [ "$ONLY_SET" -eq 0 ] && [ -f "${BIN_DIR}/.installed-mode" ]; then
  EXISTING_MODE="$(tr -d '[:space:]' < "${BIN_DIR}/.installed-mode")"
  EXISTING_RANK="$(mode_rank "$EXISTING_MODE")"
  TARGET_RANK="$(mode_rank "$MODE")"
  SKILL_OK=1
  if [ "$WITH_SKILL" -eq 1 ] && [ ! -f "${SKILL_DIR}/SKILL.md" ]; then
    SKILL_OK=0
  fi
  if [ "$EXISTING_RANK" -ge "$TARGET_RANK" ] && [ "$TARGET_RANK" -gt 0 ] && [ "$SKILL_OK" -eq 1 ] && [ -x "${BIN_DIR}/peek-data" ]; then
    link_into_prefix_bin
    echo "antigravity-cloud-tools (${EXISTING_MODE}) already installed at ${BIN_DIR} (use --force to reinstall)"
    if [ -n "$LINK_BIN_DIR" ] && [ "$LINKED_COUNT" -gt 0 ]; then
      echo "PATH_LINKS=${LINK_BIN_DIR} (${LINKED_COUNT} linked; ready in new sessions)"
    elif ! is_on_orig_path "$BIN_DIR"; then
      echo "PATH_HINT: export PATH=\"${BIN_DIR}:\$PATH\""
    fi
    exit 0
  fi
fi

fetch() {
  local args=(-fsSL --retry 3 --retry-delay 1 --retry-connrefused --connect-timeout 10)
  if [ -n "${CURL_USER_AGENT:-}" ]; then
    args+=(-A "$CURL_USER_AGENT")
  fi
  curl "${args[@]}" "$@"
}

mkdir -p "$BIN_DIR" "$LIB_DIR"
export PATH="${BIN_DIR}:${PATH}"
update_shell_profiles

# Locate repo root (local clone or fetch tarball when piped)
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# Android/Termux Bionic native package bootstrap (single batched transaction)
PKG_UPDATED=0
pkg_available() {
  local pkg_name="$1"
  if command -v apt-cache >/dev/null 2>&1; then
    apt-cache show "$pkg_name" >/dev/null 2>&1
    return $?
  fi
  return 0
}

ensure_pkg_index() {
  if [ "$PKG_UPDATED" -eq 0 ]; then
    PKG_UPDATED=1
    DEBIAN_FRONTEND=noninteractive pkg update -y >/dev/null 2>&1 || true
  fi
}

if [ "$IS_ANDROID" -eq 1 ] && [ "$HAS_PKG" -eq 1 ] && [ "$NO_PKG" -eq 0 ]; then
  PKG_LIST=()
  if [ "$HAS_PYTHON" -eq 0 ]; then
    if ! pkg_available "python"; then
      ensure_pkg_index
    fi
    if pkg_available "python"; then
      PKG_LIST+=("python")
    fi
  fi

  # Queue Bionic-native ARM64 packages for requested CLI tools
  TOOL_SPECS=(
    "slim:rtk" "slim:rg" "slim:fd" "slim:tokei" "slim:eza"
    "minimal:uv"
    "core:sd" "core:yq" "core:mdq" "core:htmlq" "core:difft" "core:ast-grep" "core:ruff"
    "full:dasel" "full:ruplacer" "full:f2" "full:lychee" "full:duckdb"
  )
  for spec in "${TOOL_SPECS[@]}"; do
    tier="${spec%%:*}"
    cmd="${spec##*:}"
    should_install "$cmd" "$tier" || continue
    if [ "$FORCE" -eq 0 ] && bin_exec_ok "${BIN_DIR}/${cmd}"; then
      continue
    fi
    if [ "$FORCE" -eq 0 ] && command -v "$cmd" >/dev/null 2>&1; then
      existing_loc="$(command -v "$cmd")"
      if [ "$existing_loc" != "${BIN_DIR}/${cmd}" ] && bin_exec_ok "$existing_loc"; then
        continue
      fi
    fi
    pkg_name="$(termux_pkg_for "$cmd")"
    [ -n "$pkg_name" ] || continue
    if ! pkg_available "$pkg_name" && [ "$PKG_UPDATED" -eq 0 ]; then
      ensure_pkg_index
    fi
    if pkg_available "$pkg_name"; then
      PKG_LIST+=("$pkg_name")
    fi
  done

  if [ "${#PKG_LIST[@]}" -gt 0 ]; then
    echo "INFO: installing Android ARM64 packages via pkg: ${PKG_LIST[*]}" >&2
    if ! DEBIAN_FRONTEND=noninteractive pkg install -y "${PKG_LIST[@]}" >/dev/null 2>&1; then
      echo "WARN: batch pkg install failed; retrying individual packages where possible." >&2
      for p in "${PKG_LIST[@]}"; do
        DEBIAN_FRONTEND=noninteractive pkg install -y "$p" >/dev/null 2>&1 || true
      done
    fi
    check_python
  fi
fi

SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  CANDIDATE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [ -d "${CANDIDATE}/bin" ]; then
    SCRIPT_DIR="$CANDIDATE"
  fi
fi

# Extract only pure-Python ./.bundle-meta/ai_kit from slim release bundle (no x86_64 binaries installed)
install_ai_kit_from_bundle_meta() {
  local meta_dir="${TMP_DIR}/ai_kit_meta"
  local bundle_base="https://github.com/${REPO}/releases/download/${BUNDLE_TAG}"
  local exts=("tar.gz")
  local ext extracted=0
  if command -v zstd >/dev/null 2>&1; then
    exts=("tar.zst" "tar.gz")
  fi
  mkdir -p "$meta_dir"
  for ext in "${exts[@]}"; do
    if [ "$ext" = "tar.zst" ]; then
      if fetch "${bundle_base}/slim-linux-x86_64.tar.zst" 2>/dev/null | zstd -d -q | tar -xf - -C "$meta_dir" ./.bundle-meta/ai_kit 2>/dev/null; then
        extracted=1
        break
      fi
    else
      if fetch "${bundle_base}/slim-linux-x86_64.tar.gz" 2>/dev/null | tar -xzf - -C "$meta_dir" ./.bundle-meta/ai_kit 2>/dev/null; then
        extracted=1
        break
      fi
    fi
  done
  if [ "$extracted" -eq 1 ] && [ -d "${meta_dir}/.bundle-meta/ai_kit" ]; then
    rm -rf "${LIB_DIR}/ai_kit"
    mv "${meta_dir}/.bundle-meta/ai_kit" "${LIB_DIR}/ai_kit"
    write_ai_kit_wrappers
    return 0
  fi
  return 1
}

install_custom_from_repo() {
  local src="$1"
  local installed_any=0
  if [ -d "${src}/bin" ]; then
    for f in "${src}/bin/"*; do
      [ -f "$f" ] || continue
      local name
      name="$(basename "$f")"
      cp "$f" "${BIN_DIR}/${name}"
      chmod +x "${BIN_DIR}/${name}"
      installed_any=1
    done
  fi

  if [ -d "${src}/packages/ai-kit/src/ai_kit" ]; then
    rm -rf "${LIB_DIR}/ai_kit"
    cp -R "${src}/packages/ai-kit/src/ai_kit" "${LIB_DIR}/ai_kit"
    write_ai_kit_wrappers
    installed_any=1
  elif [ -d "${LIB_DIR}/ai_kit" ]; then
    write_ai_kit_wrappers
    installed_any=1
  elif install_ai_kit_from_bundle_meta; then
    installed_any=1
  else
    echo "INFO: ai_kit source not present in ${REF}; skipped peek-data/diff-struct/fold-log." >&2
  fi

  if [ "$WITH_SKILL" -eq 1 ] && [ -f "${src}/skills/cloud-token-tools/SKILL.md" ]; then
    mkdir -p "$SKILL_DIR"
    cp "${src}/skills/cloud-token-tools/SKILL.md" "${SKILL_DIR}/SKILL.md"
    echo "Skill installed to ${SKILL_DIR}/SKILL.md"
  fi
  [ "$installed_any" -eq 1 ]
}

CUSTOM_INSTALLED=0
if [ -n "$SCRIPT_DIR" ]; then
  if install_custom_from_repo "$SCRIPT_DIR"; then
    CUSTOM_INSTALLED=1
  fi
fi

# Zero-dependency asset URL matchers (work with or without Python)
parse_asset_url_json() {
  local pattern="$1"
  if [ "$HAS_PYTHON" -eq 1 ]; then
    "$PYTHON_BIN" -c "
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
    return $?
  fi
  if command -v jq >/dev/null 2>&1; then
    local jq_url
    jq_url="$(jq -r --arg re "$pattern" '.assets[]? | select(.name | test($re)) | .browser_download_url' 2>/dev/null | head -n 1 || true)"
    if [ -n "$jq_url" ]; then
      printf '%s\n' "$jq_url"
      return 0
    fi
    return 1
  fi
  local url name
  while IFS= read -r url; do
    [ -n "$url" ] || continue
    name="${url##*/}"
    if grep -Eq "$pattern" <<< "$name"; then
      printf '%s\n' "$url"
      return 0
    fi
  done < <(grep -Eo '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]+"' | sed 's/.*"browser_download_url"[[:space:]]*:[[:space:]]*"//;s/"$//' || true)
  return 1
}

parse_asset_url_html() {
  local pattern="$1" href name
  while IFS= read -r href; do
    [ -n "$href" ] || continue
    name="${href##*/}"
    if grep -Eq "$pattern" <<< "$name"; then
      printf 'https://github.com%s\n' "$href"
      return 0
    fi
  done < <(grep -Eo 'href="/[^"]+/releases/download/[^"]+"' | sed 's/^href="//;s/"$//' || true)
  return 1
}

gh_latest_url() {
  local repo="$1" pattern="$2" json=""

  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    json="$(gh api "repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -z "$json" ] && [ -n "${GITHUB_TOKEN:-}" ]; then
    json="$(fetch -H "Authorization: Bearer ${GITHUB_TOKEN}" "https://api.github.com/repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -n "$json" ]; then
    printf '%s' "$json" | parse_asset_url_json "$pattern" && return 0
  fi

  # Zero-API-quota fallback via releases/latest redirect + expanded_assets HTML (no Python required)
  local latest_url tag html
  latest_url="$(fetch -o /dev/null -w '%{url_effective}' "https://github.com/${repo}/releases/latest" 2>/dev/null || true)"
  tag="${latest_url##*/}"
  if [ -n "$tag" ] && [ "$tag" != "latest" ]; then
    html="$(fetch "https://github.com/${repo}/releases/expanded_assets/${tag}" 2>/dev/null || true)"
    if [ -n "$html" ]; then
      printf '%s' "$html" | parse_asset_url_html "$pattern" && return 0
    fi
  fi

  # Final fallback: unauthenticated REST API
  json="$(fetch "https://api.github.com/repos/${repo}/releases/latest" 2>/dev/null || true)"
  [ -n "$json" ] || return 1
  printf '%s' "$json" | parse_asset_url_json "$pattern"
}

record_skip() {
  printf '%s\n' "$1" >> "${TMP_DIR}/skipped_tools"
}

install_bin() {
  local cmd="$1" source="$2" pattern="${3:-}" bin_name="${4:-$1}" fallback_pattern="${5:-}"
  if [ "$FORCE" -eq 0 ]; then
    if bin_exec_ok "${BIN_DIR}/${cmd}"; then
      return 0
    fi
    if loc="$(command -v "$cmd" 2>/dev/null)" && [ "$loc" != "${BIN_DIR}/${cmd}" ] && bin_exec_ok "$loc"; then
      return 0
    fi
  fi

  local url="" work
  case "$source" in
    https://*|http://*) url="$source" ;;
    *)
      if [ -n "$pattern" ]; then
        url="$(gh_latest_url "$source" "$pattern" || true)"
      fi
      if [ -z "$url" ] && [ -n "$fallback_pattern" ]; then
        url="$(gh_latest_url "$source" "$fallback_pattern" || true)"
      fi
      if [ -z "$url" ]; then
        echo "WARN: failed to resolve ${cmd} (${source}) for ${PLATFORM_LABEL}" >&2
        record_skip "$cmd"
        return 0
      fi
      ;;
  esac

  work="${TMP_DIR}/dl_${cmd}"
  mkdir -p "$work"
  case "$url" in
    *.tar.gz|*.tgz)
      if ! fetch "$url" | tar -xz -C "$work"; then
        echo "WARN: failed to download/extract ${cmd}" >&2
        record_skip "$cmd"
        return 0
      fi
      ;;
    *.tar.xz)
      if ! fetch "$url" | tar -xJ -C "$work"; then
        echo "WARN: failed to download/extract ${cmd}" >&2
        record_skip "$cmd"
        return 0
      fi
      ;;
    *.zip)
      if ! fetch "$url" -o "${work}/pkg.zip"; then
        echo "WARN: failed to download ${cmd}" >&2
        record_skip "$cmd"
        return 0
      fi
      if command -v unzip >/dev/null 2>&1; then
        unzip -q -o "${work}/pkg.zip" -d "$work"
      elif [ "$HAS_PYTHON" -eq 1 ]; then
        "$PYTHON_BIN" -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "${work}/pkg.zip" "$work"
      else
        echo "WARN: neither unzip nor python3 available to extract ${cmd}" >&2
        record_skip "$cmd"
        return 0
      fi
      ;;
    *)
      if ! fetch "$url" -o "${work}/${bin_name}"; then
        echo "WARN: failed to download ${cmd}" >&2
        record_skip "$cmd"
        return 0
      fi
      ;;
  esac

  local found
  found="$(find "$work" -type f -name "$bin_name" | head -n 1)"
  if [ -n "$found" ]; then
    chmod +x "$found"
    if ! bin_exec_ok "$found"; then
      echo "WARN: downloaded binary for ${cmd} is not runnable on ${PLATFORM_LABEL}; skipping." >&2
      record_skip "$cmd"
      return 0
    fi
    cp "$found" "${BIN_DIR}/${cmd}"
    chmod +x "${BIN_DIR}/${cmd}"
  else
    echo "WARN: binary ${bin_name} not found in archive for ${cmd}" >&2
    record_skip "$cmd"
  fi
}

# Fast path: single-request all-in-one prebuilt bundle from GitHub Releases (Linux x86_64)
BUNDLE_INSTALLED=0
if [ "$USE_BUNDLE" -eq 1 ]; then
  BUNDLE_BASE="https://github.com/${REPO}/releases/download/${BUNDLE_TAG}"
  EXTS=("tar.gz")
  if command -v zstd >/dev/null 2>&1; then
    EXTS=("tar.zst" "tar.gz")
  fi

  SUMS_PID=""
  if [ "$NO_VERIFY" -eq 0 ] && command -v sha256sum >/dev/null 2>&1; then
    fetch "${BUNDLE_BASE}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt" 2>/dev/null &
    SUMS_PID=$!
  fi

  for ext in "${EXTS[@]}"; do
    BUNDLE_NAME="${MODE}-linux-x86_64.${ext}"
    if [ "$NO_VERIFY" -eq 1 ]; then
      if [ "$ext" = "tar.zst" ]; then
        if fetch "${BUNDLE_BASE}/${BUNDLE_NAME}" 2>/dev/null | zstd -d -q | tar -xf - -C "$BIN_DIR"; then
          BUNDLE_INSTALLED=1
          break
        fi
      else
        if fetch "${BUNDLE_BASE}/${BUNDLE_NAME}" 2>/dev/null | tar -xzf - -C "$BIN_DIR"; then
          BUNDLE_INSTALLED=1
          break
        fi
      fi
    else
      if fetch "${BUNDLE_BASE}/${BUNDLE_NAME}" -o "${TMP_DIR}/${BUNDLE_NAME}" 2>/dev/null; then
        VERIFY_OK=1
        if [ -n "$SUMS_PID" ]; then
          wait "$SUMS_PID" 2>/dev/null || true
          SUMS_PID=""
        fi
        if [ -s "${TMP_DIR}/SHA256SUMS.txt" ] && grep -q "  ${BUNDLE_NAME}$" "${TMP_DIR}/SHA256SUMS.txt"; then
          if ! (cd "$TMP_DIR" && grep "  ${BUNDLE_NAME}$" SHA256SUMS.txt | sha256sum -c - >/dev/null 2>&1); then
            echo "WARN: bundle SHA256 verification failed; falling back to upstream downloads" >&2
            VERIFY_OK=0
          fi
        fi
        if [ "$VERIFY_OK" -eq 1 ]; then
          if [ "$ext" = "tar.zst" ]; then
            zstd -d -q -c "${TMP_DIR}/${BUNDLE_NAME}" | tar -xf - -C "$BIN_DIR"
          else
            tar -xzf "${TMP_DIR}/${BUNDLE_NAME}" -C "$BIN_DIR"
          fi
          BUNDLE_INSTALLED=1
          break
        fi
      fi
    fi
  done

  if [ -n "$SUMS_PID" ]; then
    wait "$SUMS_PID" 2>/dev/null || true
  fi

  if [ "$BUNDLE_INSTALLED" -eq 1 ]; then
    if [ -d "${BIN_DIR}/.bundle-meta" ]; then
      if [ "$CUSTOM_INSTALLED" -eq 0 ] && [ "$REF" = "main" ]; then
        if [ -d "${BIN_DIR}/.bundle-meta/ai_kit" ]; then
          rm -rf "${LIB_DIR}/ai_kit"
          mv "${BIN_DIR}/.bundle-meta/ai_kit" "${LIB_DIR}/ai_kit"
          # Ensure wrappers resolve ai_kit relative to BIN_DIR across HOME/user mismatches
          write_ai_kit_wrappers
          CUSTOM_INSTALLED=1
        fi
        if [ "$WITH_SKILL" -eq 1 ] && [ -f "${BIN_DIR}/.bundle-meta/SKILL.md" ]; then
          mkdir -p "$SKILL_DIR"
          mv "${BIN_DIR}/.bundle-meta/SKILL.md" "${SKILL_DIR}/SKILL.md"
          echo "Skill installed to ${SKILL_DIR}/SKILL.md"
        fi
      fi
      rm -rf "${BIN_DIR}/.bundle-meta"
    fi
    find "$BIN_DIR" -maxdepth 1 -type f ! -name '.*' -exec chmod +x {} + 2>/dev/null || true
  fi
fi

# Fetch repo tarball only if custom helpers were not installed locally or via bundle
if [ "$CUSTOM_INSTALLED" -eq 0 ]; then
  if [ "$HAS_PYTHON" -eq 1 ]; then
    mkdir -p "${TMP_DIR}/repo"
    fetch "https://github.com/${REPO}/archive/${REF}.tar.gz" | tar -xz --strip-components=1 -C "${TMP_DIR}/repo"
    if install_custom_from_repo "${TMP_DIR}/repo"; then
      CUSTOM_INSTALLED=1
    fi
  else
    if [ "$IS_ANDROID" -eq 1 ]; then
      echo "WARN: python3 not found; skipping Python helpers (bin/* and ai-kit). Install with: pkg install -y python" >&2
    else
      echo "WARN: python3 not found; skipping custom Python helpers (bin/* and ai-kit)." >&2
    fi
  fi
fi

# Fallback or --only / aarch64 mode: install remaining requested binaries in parallel
if [ "$BUNDLE_INSTALLED" -eq 0 ]; then
  PIDS=()
  spawn_if() {
    local tier="$1"; shift
    local cmd="$1"
    if should_install "$cmd" "$tier"; then
      install_bin "$@" &
      PIDS+=($!)
    fi
  }

  # On Android Bionic, skip upstream gnu-only binaries (dynamic glibc linker is absent).
  skip_unsupported() {
    local tier="$1" cmd="$2" reason="$3"
    if should_install "$cmd" "$tier"; then
      if [ "$FORCE" -eq 0 ]; then
        if bin_exec_ok "${BIN_DIR}/${cmd}"; then
          return 0
        fi
        if loc="$(command -v "$cmd" 2>/dev/null)" && [ "$loc" != "${BIN_DIR}/${cmd}" ] && bin_exec_ok "$loc"; then
          return 0
        fi
      fi
      echo "INFO: skipping ${cmd} on ${PLATFORM_LABEL} (${reason})." >&2
      record_skip "$cmd"
    fi
  }

  if [ "$ARCH_NORM" = "aarch64" ]; then
    # Slim tier
    spawn_if slim    rtk      "rtk-ai/rtk"            'rtk-aarch64-unknown-linux-musl\.tar\.gz$'
    spawn_if slim    rg       "BurntSushi/ripgrep"    'ripgrep-.*-aarch64-unknown-linux-musl\.tar\.gz$' "rg" "$([ "$IS_ANDROID" -eq 0 ] && echo 'ripgrep-.*-aarch64-unknown-linux-gnu\.tar\.gz$' || true)"
    spawn_if slim    fd       "sharkdp/fd"            'fd-.*-aarch64-unknown-linux-musl\.tar\.gz$'
    if [ "$IS_ANDROID" -eq 0 ]; then
      spawn_if slim  tokei    "XAMPPRocky/tokei"      'tokei-aarch64-unknown-linux-gnu\.tar\.gz$'
      spawn_if slim  eza      "eza-community/eza"     'eza_aarch64-unknown-linux-gnu\.tar\.gz$'
    else
      skip_unsupported slim tokei "no static/musl aarch64 release; install via pkg install tokei"
      skip_unsupported slim eza   "no static/musl aarch64 release; install via pkg install eza"
    fi

    # Minimal tier
    spawn_if minimal uv       "astral-sh/uv"          'uv-aarch64-unknown-linux-musl\.tar\.gz$'
    if [ "$MODE" = "minimal" ]; then
      spawn_if minimal rtk    "rtk-ai/rtk"            'rtk-aarch64-unknown-linux-musl\.tar\.gz$'
    fi

    # Core tier
    spawn_if core    sd       "chmln/sd"              'sd-.*-aarch64-unknown-linux-musl\.tar\.gz$'
    spawn_if core    yq       "mikefarah/yq"          'yq_linux_arm64$'                                  "yq"
    skip_unsupported core mdq   "no prebuilt Linux aarch64 release; use cargo install"
    skip_unsupported core htmlq "no prebuilt Linux aarch64 release; use cargo install"
    if [ "$IS_ANDROID" -eq 0 ]; then
      spawn_if core  difft    "Wilfred/difftastic"    'difft-.*aarch64-unknown-linux-gnu\.tar\.gz$'
    else
      skip_unsupported core difft "no static/musl aarch64 release; install via pkg install difftastic"
    fi
    spawn_if core    ast-grep "ast-grep/ast-grep"     'app-aarch64-unknown-linux-musl\.zip$'             "ast-grep" "$([ "$IS_ANDROID" -eq 0 ] && echo 'app-aarch64-unknown-linux-gnu\.zip$' || true)"
    spawn_if core    ruff     "astral-sh/ruff"        'ruff-aarch64-unknown-linux-musl\.tar\.gz$'

    # Full tier
    spawn_if full    dasel    "TomWright/dasel"       'dasel_linux_arm64$'                               "dasel"
    skip_unsupported full ruplacer "no prebuilt Linux aarch64 release; use cargo install"
    spawn_if full    f2       "ayoisaiah/f2"          'f2_.*_linux_arm64\.tar\.gz$'
    spawn_if full    lychee   "lycheeverse/lychee"    'lychee-.*aarch64-unknown-linux-musl\.tar\.gz$'
    spawn_if full    duckdb   "duckdb/duckdb"         'duckdb[-_]cli-linux-arm64-musl\.tar\.gz$'         "duckdb" "$([ "$IS_ANDROID" -eq 0 ] && echo 'duckdb[-_]cli-linux-arm64\.tar\.gz$' || true)"
  else
    # Linux x86_64 upstream fallback (unchanged targets)
    spawn_if slim    rtk      "rtk-ai/rtk"            'rtk-x86_64-unknown-linux-musl\.tar\.gz$'
    spawn_if slim    rg       "BurntSushi/ripgrep"    'ripgrep-.*-x86_64-unknown-linux-musl\.tar\.gz$'
    spawn_if slim    fd       "sharkdp/fd"            'fd-.*-x86_64-unknown-linux-musl\.tar\.gz$'
    spawn_if slim    tokei    "https://github.com/XAMPPRocky/tokei/releases/download/v12.1.2/tokei-x86_64-unknown-linux-musl.tar.gz"
    spawn_if slim    eza      "eza-community/eza"     'eza_x86_64-unknown-linux-musl\.tar\.gz$'

    # Minimal tier
    spawn_if minimal uv       "astral-sh/uv"          'uv-x86_64-unknown-linux-musl\.tar\.gz$'
    if [ "$MODE" = "minimal" ]; then
      spawn_if minimal rtk    "rtk-ai/rtk"            'rtk-x86_64-unknown-linux-musl\.tar\.gz$'
    fi

    # Core tier
    spawn_if core    sd       "chmln/sd"              'sd-.*-x86_64-unknown-linux-musl\.tar\.gz$'
    spawn_if core    yq       "mikefarah/yq"          'yq_linux_amd64$'                                  "yq"
    spawn_if core    mdq      "yshavit/mdq"           'mdq-linux-x64-musl\.tar\.gz$'
    spawn_if core    htmlq    "mgdm/htmlq"            'htmlq-x86_64-linux\.tar\.gz$'
    spawn_if core    difft    "Wilfred/difftastic"    'difft-.*x86_64-unknown-linux-musl\.tar\.gz$'
    spawn_if core    ast-grep "ast-grep/ast-grep"     'app-x86_64-unknown-linux-gnu\.zip$'               "ast-grep"
    spawn_if core    ruff     "astral-sh/ruff"        'ruff-x86_64-unknown-linux-musl\.tar\.gz$'

    # Full tier
    spawn_if full    dasel    "TomWright/dasel"       'dasel_linux_amd64$'                               "dasel"
    spawn_if full    ruplacer "your-tools/ruplacer"   'ruplacer-.*x86_64-unknown-linux-gnu\.tar\.xz$'
    spawn_if full    f2       "ayoisaiah/f2"          'f2_.*_linux_amd64\.tar\.gz$'
    spawn_if full    lychee   "lycheeverse/lychee"    'lychee-.*x86_64-unknown-linux-musl\.tar\.gz$'
    spawn_if full    duckdb   "duckdb/duckdb"         'duckdb[-_]cli-linux-amd64\.tar\.gz$'              "duckdb"
  fi

  for pid in "${PIDS[@]}"; do
    wait "$pid" || true
  done
fi

# Convenience alias: sg -> ast-grep if available
if [ -x "${BIN_DIR}/ast-grep" ]; then
  ln -sf "ast-grep" "${BIN_DIR}/sg"
fi

# On Android, symlink installed commands into writable $PREFIX/bin (already on default non-login PATH)
link_into_prefix_bin

# Record installed mode for idempotent fast-skip (only when not using --only and Python helpers installed)
if [ "$ONLY_SET" -eq 0 ] && [ "$CUSTOM_INSTALLED" -eq 1 ]; then
  printf '%s\n' "$MODE" > "${BIN_DIR}/.installed-mode"
fi

ELAPSED=$((SECONDS - START_SEC))
LABEL="$MODE"
[ "$ONLY_SET" -eq 1 ] && LABEL="only:${ONLY_TOOLS:-none}"
echo "antigravity-cloud-tools (${LABEL}, ${PLATFORM_LABEL}) installed in ${ELAPSED}s"
echo "  BIN_DIR=${BIN_DIR}"
echo "  LIB_DIR=${LIB_DIR}"
if [ -n "$LINK_BIN_DIR" ] && [ "$LINKED_COUNT" -gt 0 ]; then
  echo "  PATH_LINKS=${LINK_BIN_DIR} (${LINKED_COUNT} linked; ready in new sessions without export PATH)"
fi
if ! is_on_orig_path "$BIN_DIR" && { [ -z "$LINK_BIN_DIR" ] || [ "$LINKED_COUNT" -eq 0 ]; }; then
  if [ "${#RC_FILES_READY[@]}" -gt 0 ]; then
    echo "  PATH_PERSISTED=${RC_FILES_READY[*]} (active in interactive sessions; current session: export PATH=\"${BIN_DIR}:\$PATH\")"
  else
    echo "  PATH_HINT=export PATH=\"${BIN_DIR}:\$PATH\""
  fi
fi
if [ -s "${TMP_DIR}/skipped_tools" ]; then
  SKIPPED_LIST="$(sort -u "${TMP_DIR}/skipped_tools" | tr '\n' ' ')"
  echo "  SKIPPED=${SKIPPED_LIST% }"
fi
LOCAL_BINS=()
for _f in "${BIN_DIR}"/*; do
  [ -e "$_f" ] || continue
  LOCAL_BINS+=("$(basename "$_f")")
done
if [ "${#LOCAL_BINS[@]}" -gt 0 ]; then
  printf '%s\n' "${LOCAL_BINS[@]}" | sort | tr '\n' ' '; echo
fi
