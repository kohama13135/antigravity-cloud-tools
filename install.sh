#!/usr/bin/env bash
set -euo pipefail

# Antigravity Cloud & Android ARM64 (antigravity-android / Termux) fast installer
# Supports:
#   - Linux x86_64 (Cloud Antigravity / Gemini Task / AI Studio) via single-pass streaming prebuilt bundles
#   - Linux aarch64 (glibc/musl) via prebuilt bundle (when published) or manifest/parallel upstream releases
#   - Android aarch64 Bionic (Yhoanes/antigravity-android / com.agy / Termux) via parallel pkg + static/musl releases
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
#   curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --android-dev
#   bash install.sh [--minimal | --slim | --ai-studio | --core | --android-dev | --full] [--fast | --no-verify | --verify] [--no-bundle] [--no-pkg] [--no-npm] [--force] [--with-skill] [--no-rc] [--gh-login | --no-gh-login] [--ref <branch|tag>]
#   bash install.sh --only rg,fd,adb,xq,jq,ktlint
#   bash install.sh --check
# Optional env vars:
#   BIN_DIR          Target bin directory (auto-detected if unset: prefers writable PATH */.local/bin)
#   LIB_DIR          Target ai-kit lib directory (default: <parent-of-BIN_DIR>/lib/ai-kit)
#   SKILL_DIR        Target skill directory for --with-skill (default: $HOME/.agents/skills/cloud-token-tools)
#   REF              Git branch or tag to fetch (default: main)
#   BUNDLE_TAG       GitHub Release tag for prebuilt bundles (default: bundles-latest)
#   GITHUB_BASE      Override GitHub web base URL (default: https://github.com)
#   GITHUB_API_BASE  Override GitHub API base URL (default: https://api.github.com)
#   CURL_USER_AGENT  Custom User-Agent header for all HTTP requests
#   GITHUB_TOKEN     Optional token to avoid GitHub API rate limits
#   NO_RC            Set to 1 to skip editing shell startup files
#   NO_PKG           Set to 1 to skip Termux/Android pkg installs
#   NO_NPM           Set to 1 to skip npm CLI installs (tsc, tsx, eslint, taze, serwist)
#   NO_LINK          Set to 1 to skip symlinking commands into Android $PREFIX/bin
#   NO_GH_LOGIN      Set to 1 to skip GitHub browser auth check/login after --full install
#   GH_LOGIN         Set to 1 to run GitHub browser auth check/login regardless of install mode
#   RANGE_JOBS       Parallel HTTP Range chunks for prebuilt bundles (default: 8; set 1 to disable)
#   USE_MISE         Set to 1 to delegate non-bundle/fallback installs to mise + mise.toml (aqua/github/npm)

REPO="kohama13135/antigravity-cloud-tools"
REF="${REF:-main}"
BUNDLE_TAG="${BUNDLE_TAG:-bundles-latest}"
GITHUB_BASE="${GITHUB_BASE:-https://github.com}"
GITHUB_API_BASE="${GITHUB_API_BASE:-https://api.github.com}"
GITHUB_BASE="${GITHUB_BASE%/}"
GITHUB_API_BASE="${GITHUB_API_BASE%/}"
BUNDLE_BASE="${GITHUB_BASE}/${REPO}/releases/download/${BUNDLE_TAG}"
SKILL_DIR="${SKILL_DIR:-${HOME}/.agents/skills/cloud-token-tools}"
NO_RC="${NO_RC:-0}"
NO_PKG="${NO_PKG:-0}"
NO_NPM="${NO_NPM:-0}"
NO_LINK="${NO_LINK:-0}"
NO_GH_LOGIN="${NO_GH_LOGIN:-0}"
FORCE_GH_LOGIN="${GH_LOGIN:-0}"
RANGE_JOBS="${RANGE_JOBS:-8}"
case "$RANGE_JOBS" in
  ''|*[!0-9]*) RANGE_JOBS=8 ;;
  0) RANGE_JOBS=1 ;;
esac
[ "$RANGE_JOBS" -gt 16 ] && RANGE_JOBS=16
ORIG_PATH="${PATH}"
MODE="core"
USE_BUNDLE=1
USE_MISE="${USE_MISE:-0}"
NO_VERIFY=0
VERIFY_EXPLICIT=0
FORCE=0
UPDATE_EXISTING=1
SYNC_UPDATE=0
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
    --android-dev|--android) MODE="android-dev" ;;
    --full)       MODE="full" ;;
    --fast|--no-verify) NO_VERIFY=1 ;;
    --verify)
      NO_VERIFY=0
      VERIFY_EXPLICIT=1
      ;;
    --no-bundle)  USE_BUNDLE=0 ;;
    --use-mise)   USE_MISE=1 ;;
    --no-pkg)     NO_PKG=1 ;;
    --no-npm|--skip-npm) NO_NPM=1 ;;
    --no-link)    NO_LINK=1 ;;
    --force)      FORCE=1 ;;
    --update)     UPDATE_EXISTING=1 ;;
    --no-update)  UPDATE_EXISTING=0 ;;
    --check)      CHECK_ONLY=1 ;;
    --with-skill) WITH_SKILL=1 ;;
    --no-rc)      NO_RC=1 ;;
    --gh-login)   FORCE_GH_LOGIN=1; NO_GH_LOGIN=0 ;;
    --no-gh-login) NO_GH_LOGIN=1 ;;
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
      echo "Usage: install.sh [--minimal | --slim | --ai-studio | --core | --android-dev | --full] [--fast | --no-verify | --verify] [--no-bundle] [--use-mise] [--no-pkg] [--no-npm] [--no-link] [--update | --no-update] [--force] [--with-skill] [--no-rc] [--gh-login | --no-gh-login] [--ref <branch|tag>] [--only tool1,tool2] [--check]"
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

# Probe optional host utilities once up front
HAS_ZSTD=0
ZSTD_BIN=""
ZSTD_MT_FLAG=""
if command -v zstd >/dev/null 2>&1; then
  HAS_ZSTD=1
  ZSTD_BIN="$(command -v zstd)"
  if "$ZSTD_BIN" -d -T0 -q -c /dev/null >/dev/null 2>&1; then
    ZSTD_MT_FLAG="-T0"
  fi
fi
HAS_PY_ZSTD=0
if [ "$HAS_ZSTD" -eq 0 ] && [ "$HAS_PYTHON" -eq 1 ] && "$PYTHON_BIN" -c 'import compression.zstd' >/dev/null 2>&1; then
  HAS_PY_ZSTD=1
fi
HAS_OUCH=0
OUCH_BIN=""
if command -v ouch >/dev/null 2>&1; then
  HAS_OUCH=1
  OUCH_BIN="$(command -v ouch)"
fi
HAS_PIGZ=0
command -v pigz >/dev/null 2>&1 && HAS_PIGZ=1
HAS_JQ=0
command -v jq >/dev/null 2>&1 && HAS_JQ=1
HAS_UNZIP=0
command -v unzip >/dev/null 2>&1 && HAS_UNZIP=1
HAS_SHA256SUM=0
command -v sha256sum >/dev/null 2>&1 && HAS_SHA256SUM=1
HAS_TEE=0
command -v tee >/dev/null 2>&1 && HAS_TEE=1
HAS_MV_T=0
if mv --version 2>/dev/null | grep -qi 'GNU coreutils'; then
  HAS_MV_T=1
fi
HAS_GNU_STAT=0
if stat -c '%s' /dev/null >/dev/null 2>&1; then
  HAS_GNU_STAT=1
fi
HAS_ARIA2C=0
command -v aria2c >/dev/null 2>&1 && HAS_ARIA2C=1
HAS_MISE=0
command -v mise >/dev/null 2>&1 && HAS_MISE=1

HAS_GH_AUTH=0
GH_AUTH_CHECKED=0
init_gh_auth() {
  [ "$GH_AUTH_CHECKED" -eq 0 ] || return 0
  GH_AUTH_CHECKED=1
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    HAS_GH_AUTH=1
  fi
}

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

BIN_DIR_EXPLICIT=0
[ -n "${BIN_DIR:-}" ] && BIN_DIR_EXPLICIT=1
BIN_DIR="$(resolve_bin_dir)"
BIN_PREFIX="$(dirname "$BIN_DIR")"
LIB_DIR="${LIB_DIR:-${BIN_PREFIX}/lib/ai-kit}"
JAR_DIR="${BIN_PREFIX}/lib/jars"
JADX_DIR="${BIN_PREFIX}/lib/jadx"
PLATFORM_TOOLS_DIR="${BIN_PREFIX}/lib/android-platform-tools"

# Guard against wrong-architecture or glibc-on-Bionic unrunnable binaries (exit 126/127)
bin_exec_ok() {
  local bin="$1" rc=0
  [ -x "$bin" ] || return 1
  "$bin" --version >/dev/null 2>&1 || rc=$?
  [ "$rc" -ne 126 ] && [ "$rc" -ne 127 ]
}

cmd_already_installed() {
  local cmd="$1" loc=""
  [ "$FORCE" -eq 0 ] || return 1
  if bin_exec_ok "${BIN_DIR}/${cmd}"; then
    return 0
  fi
  if loc="$(command -v "$cmd" 2>/dev/null)" && [ "$loc" != "${BIN_DIR}/${cmd}" ] && bin_exec_ok "$loc"; then
    return 0
  fi
  return 1
}

# Check whether ai-kit wrappers in a directory already have portable relative lookup
ai_kit_wrappers_portable() {
  local dir="${1:-$BIN_DIR}" cmd
  for cmd in peek-data diff-struct fold-log; do
    [ -x "${dir}/${cmd}" ] || return 1
    grep -q 'os.path.dirname(os.path.realpath(__file__))' "${dir}/${cmd}" 2>/dev/null || return 1
  done
  return 0
}

# Keep existing ai-kit wrapper lookup strictly portable relative to BIN_DIR
write_ai_kit_wrappers() {
  local target_dir="${1:-$BIN_DIR}" entry cmd mod
  for entry in "peek-data:peek_data" "diff-struct:diff_struct" "fold-log:fold_log"; do
    cmd="${entry%%:*}"
    mod="${entry##*:}"
    cat > "${target_dir}/${cmd}" <<'EOF'
#!/usr/bin/env python3
import os, sys
_here = os.path.dirname(os.path.realpath(__file__))
for _cand in (os.path.join(_here, "..", "lib", "ai-kit"), os.path.expanduser("~/.local/lib/ai-kit"), os.path.join(_here, ".bundle-meta")):
    if os.path.isdir(_cand):
        sys.path.insert(0, os.path.normpath(_cand))
        break
EOF
    printf 'from ai_kit.%s import main\nraise SystemExit(main())\n' "$mod" >> "${target_dir}/${cmd}"
    chmod +x "${target_dir}/${cmd}"
  done
}

# Set +x only on non-hidden regular files that lack execute bits (zero forks when already executable)
ensure_dir_executables() {
  local dir="$1" f
  local -a need_chmod=()
  for f in "${dir}"/*; do
    [ -f "$f" ] || continue
    [ -L "$f" ] && continue
    [ -x "$f" ] || need_chmod+=("$f")
  done
  if [ "${#need_chmod[@]}" -gt 0 ]; then
    chmod +x "${need_chmod[@]}" 2>/dev/null || true
  fi
}

# Map CLI command name -> Termux pkg name (empty when not reliably in official main repo)
termux_pkg_for() {
  case "$1" in
    rg)        echo "ripgrep" ;;
    fd)        echo "fd" ;;
    tokei)     echo "tokei" ;;
    eza)       echo "eza" ;;
    uv)        echo "uv" ;;
    sd)        echo "sd" ;;
    yq)        echo "yq" ;;
    jq)        echo "jq" ;;
    hyperfine) echo "hyperfine" ;;
    bat)       echo "bat" ;;
    delta)     echo "git-delta" ;;
    adb)       echo "android-tools" ;;
    fastboot)  echo "android-tools" ;;
    aapt2)     echo "aapt2" ;;
    apksigner) echo "apksigner" ;;
    apktool)   echo "apktool" ;;
    sqlite3)   echo "sqlite" ;;
    difft)     echo "difftastic" ;;
    ast-grep)  echo "ast-grep" ;;
    ruff)      echo "ruff" ;;
    dasel)     echo "dasel" ;;
    lychee)    echo "lychee" ;;
    duckdb)    echo "duckdb" ;;
    mlr)       echo "miller" ;;
    ouch)      echo "ouch" ;;
    xh)        echo "xh" ;;
    grpcurl)   echo "grpcurl" ;;
    doggo)     echo "doggo" ;;
    miniserve) echo "miniserve" ;;
    croc)      echo "croc" ;;
    gh)        echo "gh" ;;
    lazygit)   echo "lazygit" ;;
    gitleaks)  echo "gitleaks" ;;
    git-cliff) echo "git-cliff" ;;
    duf)       echo "duf" ;;
    gdu)       echo "gdu" ;;
    btm)       echo "bottom" ;;
    procs)     echo "procs" ;;
    fzf)       echo "fzf" ;;
    zoxide)    echo "zoxide" ;;
    watchexec) echo "watchexec" ;;
    tldr)      echo "tealdeer" ;;
    gum)       echo "gum" ;;
    age)       echo "age" ;;
    sops)      echo "sops" ;;
    hexyl)     echo "hexyl" ;;
    pastel)    echo "pastel" ;;
    grex)      echo "grex" ;;
    dotenv-linter) echo "dotenv-linter" ;;
    shfmt)     echo "shfmt" ;;
    shellcheck) echo "shellcheck" ;;
    fend)      echo "fend" ;;
    tspin)     echo "tailspin" ;;
    oha)       echo "oha" ;;
    viddy)     echo "viddy" ;;
    gping)     echo "gping" ;;
    qrtool)    echo "qrtool" ;;
    glow)      echo "glow" ;;
    biome)     echo "biome2" ;;
    scc)       echo "scc" ;;
    oxipng)    echo "oxipng" ;;
    git-lfs)   echo "git-lfs" ;;
    dos2unix)  echo "dos2unix" ;;
    lsof)      echo "lsof" ;;
    *)         echo "" ;;
  esac
}

mode_rank() {
  case "$1" in
    minimal)     echo 1 ;;
    slim)        echo 2 ;;
    core)        echo 3 ;;
    android-dev) echo 4 ;;
    full)        echo 5 ;;
    *)           echo 0 ;;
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
    android-dev:minimal|android-dev:slim|android-dev:core|android-dev:android-dev) return 0 ;;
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

# On Linux containers (e.g., AI Studio / root), locate writable /usr/local/bin when BIN_DIR is off default PATH
resolve_linux_link_dir() {
  [ "$IS_ANDROID" -eq 0 ] || return 1
  [ "$NO_LINK" -eq 0 ] || return 1
  [ "${BIN_DIR_EXPLICIT:-0}" -eq 0 ] || return 1
  is_on_orig_path "$BIN_DIR" && return 1
  local cand="/usr/local/bin"
  [ "$cand" != "$BIN_DIR" ] || return 1
  if [ -d "$cand" ] && [ -w "$cand" ] && is_on_orig_path "$cand"; then
    printf '%s\n' "$cand"
    return 0
  fi
  return 1
}

LINK_BIN_DIR=""
LINKED_COUNT=0
link_into_prefix_bin() {
  LINKED_COUNT=0
  if [ "$IS_ANDROID" -eq 1 ]; then
    LINK_BIN_DIR="$(resolve_android_link_dir || true)"
  else
    LINK_BIN_DIR="$(resolve_linux_link_dir || true)"
  fi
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

# GitHub CLI auth & private-repo (clone/push) readiness check + safe browser OAuth Device Flow setup
GH_AUTH_STATE="no_gh"
check_gh_repo_auth() {
  local strip_env="${1:-0}"
  GH_AUTH_STATE="no_gh"
  command -v gh >/dev/null 2>&1 || return 1

  local status_out="" status_rc=0
  local -a env_prefix=()
  if [ "$strip_env" -eq 1 ]; then
    env_prefix=(env -u GITHUB_TOKEN -u GH_TOKEN)
  fi

  status_out="$("${env_prefix[@]}" gh auth status --hostname github.com --active 2>&1)" || status_rc=$?
  if [ "$status_rc" -ne 0 ] && printf '%s' "$status_out" | grep -qiE 'unknown flag.*--active'; then
    status_rc=0
    status_out="$("${env_prefix[@]}" gh auth status --hostname github.com 2>&1)" || status_rc=$?
  fi
  if [ "$status_rc" -ne 0 ] && printf '%s' "$status_out" | grep -qiE 'unknown flag.*--hostname'; then
    status_rc=0
    status_out="$("${env_prefix[@]}" gh auth status 2>&1)" || status_rc=$?
  fi
  if [ "$status_rc" -ne 0 ]; then
    GH_AUTH_STATE="not_logged_in"
    return 1
  fi

  # Extract 'Token scopes:' for github.com, preferring the active account when multiple accounts exist.
  local scopes_line=""
  scopes_line="$(printf '%s\n' "$status_out" | awk '
    BEGIN { in_gh = 0; saw_host = 0; is_active = 0; cur_scopes = ""; first_scopes = ""; active_scopes = "" }
    /^[^[:space:]]/ {
      if (in_gh && is_active && cur_scopes != "" && active_scopes == "") active_scopes = cur_scopes
      if ($0 ~ /^github\.com([[:space:]]|$)/) { in_gh = 1; saw_host = 1 }
      else { in_gh = 0 }
      is_active = 0; cur_scopes = ""
      next
    }
    in_gh || !saw_host {
      if ($0 ~ /Logged in to/) {
        if (is_active && cur_scopes != "" && active_scopes == "") active_scopes = cur_scopes
        is_active = 0; cur_scopes = ""
      } else if ($0 ~ /Active account:[[:space:]]*true/) {
        is_active = 1
      } else if ($0 ~ /Active account:[[:space:]]*false/) {
        is_active = 0
      } else if ($0 ~ /Token scopes:/) {
        cur_scopes = $0
        if (first_scopes == "") first_scopes = $0
        if (is_active && active_scopes == "") active_scopes = $0
      }
    }
    END {
      if (active_scopes == "" && is_active && cur_scopes != "") active_scopes = cur_scopes
      if (active_scopes != "") print active_scopes
      else if (first_scopes != "") print first_scopes
    }
  ')"

  if [ -n "$scopes_line" ]; then
    # Match exact 'repo' token on 'Token scopes:' line (avoid matching 'public_repo' or 'repo:status').
    local norm_scopes=""
    norm_scopes=",$(printf '%s' "${scopes_line#*Token scopes:}" | tr -d "'\" \t\r"),"
    case "$norm_scopes" in
      *,repo,*) ;;
      *)
        GH_AUTH_STATE="missing_scope"
        return 1
        ;;
    esac
  else
    # Fine-grained PAT (no 'Token scopes:' line): verify live github.com API access succeeds
    if ! "${env_prefix[@]}" gh api --hostname github.com user >/dev/null 2>&1; then
      GH_AUTH_STATE="not_logged_in"
      return 1
    fi
  fi

  GH_AUTH_STATE="ok"
  return 0
}

git_gh_cred_ready() {
  command -v git >/dev/null 2>&1 || return 0
  local cfg_dir="${TMP_DIR:-/tmp}"
  local -a git_cmd=(git config --global --get-all credential.https://github.com.helper)
  if [ -d "$cfg_dir" ]; then
    git_cmd=(git -C "$cfg_dir" config --get-all credential.https://github.com.helper)
  fi
  # Pipe directly so command substitution never strips a trailing empty reset line ('helper = ').
  "${git_cmd[@]}" 2>/dev/null | awk '
    BEGIN { saw = 0; found = 0 }
    {
      saw = 1
      if ($0 ~ /^[[:space:]]*$/) found = 0
      else if ($0 ~ /auth git-credential/) found = 1
    }
    END { exit(saw && found ? 0 : 1) }
  '
}

ensure_gh_git_credential() {
  local strip_env="${1:-0}"
  command -v git >/dev/null 2>&1 || return 0
  if ! git_gh_cred_ready; then
    local -a env_prefix=()
    [ "$strip_env" -eq 1 ] && env_prefix=(env -u GITHUB_TOKEN -u GH_TOKEN)
    "${env_prefix[@]}" gh auth setup-git --hostname github.com >/dev/null 2>&1 \
      || "${env_prefix[@]}" gh auth setup-git >/dev/null 2>&1 || return 1
  fi
  return 0
}

should_check_gh_auth() {
  [ "$NO_GH_LOGIN" -eq 0 ] || return 1
  [ "$CHECK_ONLY" -eq 0 ] || return 1
  if [ "$FORCE_GH_LOGIN" -eq 1 ]; then
    return 0
  fi
  # Default automatic check: Linux --full installs or explicit --only gh
  [ "$IS_ANDROID" -eq 0 ] || return 1
  if [ "$MODE" = "full" ] && [ "$ONLY_SET" -eq 0 ]; then
    return 0
  fi
  if [ "$ONLY_SET" -eq 1 ]; then
    case ",${ONLY_TOOLS}," in
      *,gh,*) return 0 ;;
    esac
  fi
  return 1
}

can_prompt_tty() {
  (: </dev/tty >/dev/tty) 2>/dev/null || return 1
  if [ "$FORCE_GH_LOGIN" -eq 1 ]; then
    return 0
  fi
  [ -t 1 ] || [ -t 2 ]
}

has_gui_browser() {
  [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ] || [ -n "${BROWSER:-}" ] || command -v wslview >/dev/null 2>&1
}

setup_github_auth() {
  should_check_gh_auth || return 0
  export PATH="${BIN_DIR}:${PATH}"

  if [ "$IS_ANDROID" -eq 0 ]; then
    local agct_bin=""
    if [ -x "${BIN_DIR}/agct" ]; then
      agct_bin="${BIN_DIR}/agct"
    elif command -v agct >/dev/null 2>&1; then
      agct_bin="$(command -v agct)"
    fi
    if [ -n "$agct_bin" ]; then
      if can_prompt_tty; then
        "$agct_bin" auth --bin-dir "$BIN_DIR" && return 0
      else
        if "$agct_bin" auth --bin-dir "$BIN_DIR" --check >/dev/null 2>&1; then
          echo "  GITHUB_AUTH=ok (verified via agct)"
          return 0
        fi
      fi
    fi
  fi

  if ! command -v gh >/dev/null 2>&1; then
    echo "WARN: gh CLI not found; skipping GitHub authentication setup." >&2
    return 0
  fi

  if check_gh_repo_auth 0; then
    if ensure_gh_git_credential 0; then
      if command -v git >/dev/null 2>&1; then
        echo "  GITHUB_AUTH=ok (private repo clone/push ready via HTTPS)"
      else
        echo "  GITHUB_AUTH=ok (repo scope ready; install git to clone/push)"
      fi
    else
      echo "WARN: GitHub CLI is authenticated, but 'gh auth setup-git' failed." >&2
    fi
    return 0
  fi

  # Re-check stored hosts.yml ignoring any read-only GITHUB_TOKEN/GH_TOKEN env var
  local hosts_state="$GH_AUTH_STATE"
  if [ -n "${GITHUB_TOKEN:-}${GH_TOKEN:-}" ]; then
    if check_gh_repo_auth 1; then
      if ensure_gh_git_credential 1; then
        echo "  GITHUB_AUTH=ok (private repo clone/push ready via stored HTTPS login)"
      else
        echo "WARN: GitHub CLI is authenticated, but 'gh auth setup-git' failed." >&2
      fi
      echo "INFO: GITHUB_TOKEN/GH_TOKEN is set in this shell and may override your stored gh login." >&2
      return 0
    fi
    hosts_state="$GH_AUTH_STATE"
  fi

  local auth_cmd="login"
  if [ "$hosts_state" = "missing_scope" ]; then
    auth_cmd="refresh"
  fi

  if ! can_prompt_tty; then
    echo "INFO: GitHub is not authenticated for private repo clone/push (${hosts_state})." >&2
    if [ "$auth_cmd" = "refresh" ]; then
      echo "INFO: Run in an interactive terminal: gh auth refresh --hostname github.com --scopes repo && gh auth setup-git" >&2
    else
      echo "INFO: Run in an interactive terminal: gh auth login --hostname github.com --git-protocol https --scopes repo --web && gh auth setup-git" >&2
    fi
    return 0
  fi

  {
    printf '\n'
    echo "──────────────────────────────────────────────────────────────────"
    if [ "$auth_cmd" = "refresh" ]; then
      echo "GitHub連携の確認: ログイン済みですが、プライベートリポジトリ操作に必要な"
      echo "権限 (repo scope) が不足しています。ブラウザ経由で安全に追加します。"
    else
      echo "GitHub連携の確認: このLinux環境はまだGitHubにログインしていません。"
      echo "プライベートリポジトリのクローン/プッシュを有効にするため、"
      echo "ブラウザ経由の OAuth デバイス認証で安全に連携できます。"
    fi
    echo "  ・プロトコル : HTTPS (最小権限スコープ: repo)"
    echo "  ・認証情報   : OSキーリング / ~/.config/gh/hosts.yml (0600) に安全保存"
    echo "  ・無効化     : 次回以降は --no-gh-login でスキップ可能"
    if ! has_gui_browser; then
      echo "  ※ GUIブラウザが検出されませんでした。表示されるワンタイムコードを控え、"
      echo "     https://github.com/login/device を手元のブラウザで開いて承認してください。"
    fi
    echo "──────────────────────────────────────────────────────────────────"
  } >/dev/tty

  local reply=""
  printf 'GitHub ブラウザ認証を開始しますか？ [Y/n]: ' >/dev/tty
  IFS= read -r reply </dev/tty || reply="n"
  case "$reply" in
    [nN]|[nN][oO])
      {
        echo "  SKIP: GitHub認証をスキップしました。後から以下で連携できます:"
        if [ "$auth_cmd" = "refresh" ]; then
          echo "    gh auth refresh --hostname github.com --scopes repo && gh auth setup-git"
        else
          echo "    gh auth login --hostname github.com --git-protocol https --scopes repo --web && gh auth setup-git"
        fi
      } >/dev/tty
      return 0
      ;;
  esac

  local login_rc=0
  if [ "$auth_cmd" = "refresh" ]; then
    env -u GITHUB_TOKEN -u GH_TOKEN \
      gh auth refresh --hostname github.com --scopes repo \
      </dev/tty >/dev/tty 2>&1 || login_rc=$?
  else
    env -u GITHUB_TOKEN -u GH_TOKEN \
      gh auth login --hostname github.com --git-protocol https --scopes repo --web \
      </dev/tty >/dev/tty 2>&1 || login_rc=$?
  fi

  if [ "$login_rc" -ne 0 ]; then
    if [ "$auth_cmd" = "refresh" ]; then
      echo "WARN: GitHub browser authentication did not complete (exit ${login_rc}). Retry later with: gh auth refresh --hostname github.com --scopes repo && gh auth setup-git" >&2
    else
      echo "WARN: GitHub browser authentication did not complete (exit ${login_rc}). Retry later with: gh auth login --hostname github.com --git-protocol https --scopes repo --web && gh auth setup-git" >&2
    fi
    return 0
  fi

  # Configure git credential helper cleanly and verify stored auth state
  env -u GITHUB_TOKEN -u GH_TOKEN gh auth setup-git --hostname github.com >/dev/null 2>&1 \
    || env -u GITHUB_TOKEN -u GH_TOKEN gh auth setup-git >/dev/null 2>&1 || true

  if check_gh_repo_auth 1; then
    if command -v git >/dev/null 2>&1 && ! git_gh_cred_ready; then
      echo "WARN: GitHub login succeeded, but git credential helper is not configured. Run: gh auth setup-git" >&2
    else
      echo "  GITHUB_AUTH=ok (private repo clone/push ready via HTTPS)"
    fi
    if [ -n "${GITHUB_TOKEN:-}${GH_TOKEN:-}" ]; then
      echo "INFO: GITHUB_TOKEN/GH_TOKEN is set in this shell and may override your stored gh login." >&2
    fi
  else
    echo "WARN: GitHub login completed, but repo scope verification failed (${GH_AUTH_STATE}). Check with: gh auth status" >&2
  fi
}

is_path_noexec() {
  local target="$1"
  [ -r /proc/mounts ] || return 1
  local best_mp="" best_opts="" mp opts
  while read -r _ mp _ opts _; do
    if [ "$mp" = "/" ]; then
      if [ "${#mp}" -ge "${#best_mp}" ]; then
        best_mp="$mp"
        best_opts="$opts"
      fi
    else
      case "$target" in
        "$mp"|"$mp"/*)
          if [ "${#mp}" -ge "${#best_mp}" ]; then
            best_mp="$mp"
            best_opts="$opts"
          fi
          ;;
      esac
    fi
  done < /proc/mounts
  case ",${best_opts}," in
    *,noexec,*) return 0 ;;
    *) return 1 ;;
  esac
}

resolve_exec_tmp_dir() {
  # Honor explicit TMPDIR override when writable and executable
  if [ -n "${TMPDIR:-}" ] && [ -d "${TMPDIR}" ] && [ -w "${TMPDIR}" ]; then
    if ! is_path_noexec "${TMPDIR%/}"; then
      mktemp -d "${TMPDIR%/}/.antigravity-tmp.XXXXXX"
      return $?
    fi
  fi
  # Default to same filesystem as BIN_DIR to avoid /tmp noexec or sandbox execution denials
  if [ -d "$BIN_PREFIX" ] && [ -w "$BIN_PREFIX" ] && ! is_path_noexec "$BIN_PREFIX"; then
    mktemp -d "${BIN_PREFIX}/.antigravity-tmp.XXXXXX"
    return $?
  fi
  if [ -d "$BIN_DIR" ] && [ -w "$BIN_DIR" ] && ! is_path_noexec "$BIN_DIR"; then
    mktemp -d "${BIN_DIR}/.antigravity-tmp.XXXXXX"
    return $?
  fi
  mktemp -d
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
  for c in peek-data diff-struct fold-log code-outline docx-peek git-brief md-toc mv-ref openapi-peek pdf-toc pptx-peek sql-peek xlsx-peek uv rtk rg fd sd yq jq xq tokei eza mdq htmlq difft ast-grep ruff hyperfine bat delta adb fastboot aapt2 apksigner sqlite3 ktlint bundletool apktool jadx uber-apk-signer dasel ruplacer f2 lychee duckdb mlr ouch fx choose xh websocat grpcurl doggo miniserve croc gh lazygit gitleaks betterleaks git-cliff kondo dua duf gdu btm procs fzf zoxide watchexec tldr gum age age-keygen sops jwt step mkcert hexyl pastel grex tombi dotenv-linter shfmt shellcheck fend tspin oha viddy gping qrtool glow rip dysk csview erd sad hck jaq git-absorb xcp jnv biome dprint rumdl hk hurl actionlint zizmor opengrep trivy typos scc resvg oxipng git-lfs dos2unix lsof tsc tsx eslint taze serwist; do
    if loc="$(command -v "$c" 2>/dev/null)"; then
      printf "OK\t%-14s\t%s\n" "$c" "$loc"
    else
      printf "MISS\t%-14s\t-\n" "$c"
    fi
  done
  if command -v gh >/dev/null 2>&1; then
    check_gh_repo_auth 0 || true
    echo "GITHUB_AUTH=${GH_AUTH_STATE}"
    if command -v git >/dev/null 2>&1; then
      if git_gh_cred_ready; then
        echo "GITHUB_GIT_CRED=ok"
      else
        echo "GITHUB_GIT_CRED=missing"
      fi
    fi
  fi
  if is_path_noexec "/tmp"; then
    echo "TMP_NOEXEC=yes"
  else
    echo "TMP_NOEXEC=no"
  fi
  if is_path_noexec "$BIN_DIR"; then
    echo "BIN_NOEXEC=yes"
  else
    echo "BIN_NOEXEC=no"
  fi
  exit 0
fi

# Pre-flight checks
for req in curl tar; do
  if ! command -v "$req" >/dev/null 2>&1; then
    echo "ERROR: required command '${req}' is not installed." >&2
    exit 1
  fi
done

CURL_COMPRESSED=()
if curl --version 2>/dev/null | grep -qiE 'libz|gzip'; then
  CURL_COMPRESSED=(--compressed)
fi

TIER_TOOL_SPECS=(
  "minimal:uv"
  "slim:rtk" "slim:rg" "slim:fd" "slim:tokei" "slim:eza"
  "core:sd" "core:yq" "core:jq" "core:xq" "core:mdq" "core:htmlq" "core:difft" "core:ast-grep" "core:ruff"
  "android-dev:hyperfine" "android-dev:bat" "android-dev:delta" "android-dev:adb" "android-dev:fastboot" "android-dev:aapt2" "android-dev:apksigner" "android-dev:sqlite3" "android-dev:ktlint" "android-dev:bundletool" "android-dev:apktool" "android-dev:jadx" "android-dev:uber-apk-signer"
  "full:dasel" "full:ruplacer" "full:f2" "full:lychee" "full:duckdb" "full:mlr" "full:ouch" "full:fx" "full:choose" "full:xh" "full:websocat" "full:grpcurl" "full:doggo" "full:miniserve" "full:croc" "full:gh" "full:lazygit" "full:gitleaks" "full:betterleaks" "full:git-cliff" "full:kondo" "full:dua" "full:duf" "full:gdu" "full:btm" "full:procs" "full:fzf" "full:zoxide" "full:watchexec" "full:tldr" "full:gum" "full:age" "full:age-keygen" "full:sops" "full:jwt" "full:step" "full:mkcert" "full:hexyl" "full:pastel" "full:grex" "full:tombi" "full:dotenv-linter" "full:shfmt" "full:shellcheck" "full:fend" "full:tspin" "full:oha" "full:viddy" "full:gping" "full:qrtool" "full:glow" "full:rip" "full:dysk" "full:csview" "full:erd" "full:sad" "full:hck" "full:jaq" "full:git-absorb" "full:xcp" "full:jnv" "full:biome" "full:dprint" "full:rumdl" "full:hk" "full:hurl" "full:actionlint" "full:zizmor" "full:opengrep" "full:trivy" "full:typos" "full:scc" "full:resvg" "full:oxipng" "full:git-lfs" "full:dos2unix" "full:lsof" "full:tsc" "full:tsx" "full:eslint" "full:taze" "full:serwist"
)

collect_missing_tools() {
  local target_rank="$1" skip_csv="," s spec tier cmd
  if [ -f "${BIN_DIR}/.installed-skipped" ]; then
    while IFS= read -r s; do
      [ -n "$s" ] && skip_csv="${skip_csv}${s},"
    done < "${BIN_DIR}/.installed-skipped"
  fi
  export PATH="${BIN_DIR}:${PATH}"
  for spec in "${TIER_TOOL_SPECS[@]}"; do
    tier="${spec%%:*}"
    cmd="${spec##*:}"
    [ "$(mode_rank "$tier")" -le "$target_rank" ] || continue
    case "$skip_csv" in *",${cmd},"*) continue ;; esac
    command -v "$cmd" >/dev/null 2>&1 || printf '%s\n' "$cmd"
  done
}

# Existing install / --only handling:
# - Default (UPDATE_EXISTING=1): fast parallel sync/update (installs missing + 1-RTT tag update check)
# - --no-update (UPDATE_EXISTING=0): fast-skip when all expected tools are already present
if [ "$FORCE" -eq 0 ] && [ "$ONLY_SET" -eq 1 ] && [ "$UPDATE_EXISTING" -eq 1 ]; then
  SYNC_UPDATE=1
elif [ "$FORCE" -eq 0 ] && [ "$ONLY_SET" -eq 0 ] && [ -f "${BIN_DIR}/.installed-mode" ]; then
  EXISTING_MODE="$(tr -d '[:space:]' < "${BIN_DIR}/.installed-mode")"
  EXISTING_RANK="$(mode_rank "$EXISTING_MODE")"
  TARGET_RANK="$(mode_rank "$MODE")"
  SKILL_OK=1
  if [ "$WITH_SKILL" -eq 1 ] && [ ! -f "${SKILL_DIR}/SKILL.md" ]; then
    SKILL_OK=0
  fi
  if [ "$EXISTING_RANK" -ge "$TARGET_RANK" ] && [ "$TARGET_RANK" -gt 0 ]; then
    if [ "$UPDATE_EXISTING" -eq 1 ]; then
      SYNC_UPDATE=1
      echo "INFO: existing ${EXISTING_MODE} install detected; running fast parallel update & sync..." >&2
    elif [ "$SKILL_OK" -eq 1 ] && [ -x "${BIN_DIR}/peek-data" ]; then
      MISSING_TOOLS=()
      while IFS= read -r _mc; do
        [ -n "$_mc" ] && MISSING_TOOLS+=("$_mc")
      done < <(collect_missing_tools "$TARGET_RANK")
      if [ "${#MISSING_TOOLS[@]}" -eq 0 ]; then
        link_into_prefix_bin
        echo "antigravity-cloud-tools (${EXISTING_MODE}) already installed at ${BIN_DIR} (use --force to reinstall)"
        if [ -n "$LINK_BIN_DIR" ] && [ "$LINKED_COUNT" -gt 0 ]; then
          echo "PATH_LINKS=${LINK_BIN_DIR} (${LINKED_COUNT} linked; ready in new sessions)"
        elif ! is_on_orig_path "$BIN_DIR"; then
          echo "PATH_HINT: export PATH=\"${BIN_DIR}:\$PATH\""
        fi
        setup_github_auth
        exit 0
      fi
      echo "INFO: missing ${#MISSING_TOOLS[@]} tool(s) for ${MODE}; installing only missing ones: ${MISSING_TOOLS[*]}"
    fi
  fi
fi

fetch() {
  local args=(-fsSL --retry 3 --retry-delay 1 --retry-connrefused --connect-timeout 10)
  if [ -n "${CURL_USER_AGENT:-}" ]; then
    args+=(-A "$CURL_USER_AGENT")
  fi
  curl "${args[@]}" "$@"
}

# Fast best-effort fetch with zero retries (for optional metadata like urls.tsv / custom-tools.tar.gz)
fetch_optional() {
  local args=(-fsSL --retry 0 --connect-timeout 3 --max-time 8)
  if [ -n "${CURL_USER_AGENT:-}" ]; then
    args+=(-A "$CURL_USER_AGENT")
  fi
  curl "${args[@]}" "$@"
}

fetch_text() {
  local args=(-fsSL --retry 3 --retry-delay 1 --retry-connrefused --connect-timeout 10)
  [ "${#CURL_COMPRESSED[@]}" -gt 0 ] && args+=("${CURL_COMPRESSED[@]}")
  if [ -n "${CURL_USER_AGENT:-}" ]; then
    args+=(-A "$CURL_USER_AGENT")
  fi
  curl "${args[@]}" "$@"
}

# Single-RTT header-only request without following redirects (for Location: tag extraction)
fetch_head_noredir() {
  local args=(-fsSI --retry 2 --retry-delay 1 --retry-connrefused --connect-timeout 10)
  if [ -n "${CURL_USER_AGENT:-}" ]; then
    args+=(-A "$CURL_USER_AGENT")
  fi
  curl "${args[@]}" "$@"
}

# Batched move of non-hidden directory contents (1 fork via GNU mv -t, portable loop fallback)
move_dir_contents_fast() {
  local src_dir="$1" dest_dir="$2"
  local -a items=()
  local item
  for item in "${src_dir}"/*; do
    [ -e "$item" ] || [ -L "$item" ] || continue
    items+=("$item")
  done
  [ "${#items[@]}" -gt 0 ] || return 0
  if [ "$HAS_MV_T" -eq 1 ]; then
    mv -f -t "$dest_dir" "${items[@]}"
  else
    for item in "${items[@]}"; do
      mv -f "$item" "${dest_dir}/"
    done
  fi
}

zstd_decompress_stdout() {
  if [ "$HAS_ZSTD" -eq 1 ] && [ -n "$ZSTD_BIN" ]; then
    if [ -n "$ZSTD_MT_FLAG" ]; then
      "$ZSTD_BIN" -d "$ZSTD_MT_FLAG" -q -c
    else
      "$ZSTD_BIN" -d -q -c
    fi
  elif [ "$HAS_PY_ZSTD" -eq 1 ]; then
    "$PYTHON_BIN" -c '
import sys
from compression import zstd
out = sys.stdout.buffer
with zstd.open(sys.stdin.buffer, "rb") as src:
    while True:
        chunk = src.read(1048576)
        if not chunk:
            break
        out.write(chunk)
out.flush()
'
  else
    return 1
  fi
}

extract_tar_stream() {
  local ext="$1" dest="$2"
  case "$ext" in
    tar.zst)
      zstd_decompress_stdout | tar -xf - -C "$dest"
      ;;
    tar.gz|tgz)
      if [ "$HAS_PIGZ" -eq 1 ]; then
        pigz -d -c | tar -xf - -C "$dest"
      else
        tar -xzf - -C "$dest"
      fi
      ;;
    tar.xz)
      tar -xJf - -C "$dest"
      ;;
    *)
      return 1
      ;;
  esac
}

# Drain any trailing padding bytes after a successful tar extract so upstream curl/tee never get SIGPIPE
extract_tar_stream_drain() {
  local ext="$1" dest="$2"
  extract_tar_stream "$ext" "$dest" || return $?
  cat >/dev/null 2>&1 || true
}

# Extract a local .tar.zst file using ouch (used only when zstd/pyzstd are unavailable)
extract_tar_zst_via_ouch() {
  local archive="$1" dest="$2"
  [ "$HAS_OUCH" -eq 1 ] && [ -n "$OUCH_BIN" ] || return 1
  "$OUCH_BIN" decompress --yes --dir "$dest" "$archive" >/dev/null 2>&1 || return 1
  local archive_stem
  archive_stem="$(basename "$archive")"
  archive_stem="${archive_stem%.tar.zst}"
  if [ -n "$archive_stem" ] && [ -d "${dest}/${archive_stem}" ] && [ ! -e "${dest}/.bundle-meta" ]; then
    move_dir_contents_fast "${dest}/${archive_stem}" "$dest"
    if [ -d "${dest}/${archive_stem}/.bundle-meta" ]; then
      mv -f "${dest}/${archive_stem}/.bundle-meta" "${dest}/.bundle-meta"
    fi
    rmdir "${dest}/${archive_stem}" 2>/dev/null || true
  fi
  # Verify extraction produced at least one file/entry inside dest
  local entry
  for entry in "${dest}"/* "${dest}"/.bundle-meta; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then
      return 0
    fi
  done
  return 1
}

mkdir -p "$BIN_DIR" "$LIB_DIR"
export PATH="${BIN_DIR}:${PATH}"
update_shell_profiles

TMP_DIR="$(resolve_exec_tmp_dir)"
STAGING_DIR=""
cleanup() {
  local rc=$?
  [ -n "${TMP_DIR:-}" ] && rm -rf "$TMP_DIR" || true
  [ -n "${STAGING_DIR:-}" ] && rm -rf "$STAGING_DIR" || true
  return "$rc"
}
trap cleanup EXIT

SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  CANDIDATE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [ -d "${CANDIDATE}/bin" ]; then
    SCRIPT_DIR="$CANDIDATE"
  fi
fi

# Extract only pure-Python ai_kit (tries tiny ai-kit.tar.gz first, falls back to slim bundle meta)
install_ai_kit_from_bundle_meta() {
  local target_bin="${1:-$BIN_DIR}" target_lib="${2:-$LIB_DIR}"
  local meta_dir="${TMP_DIR}/ai_kit_meta"
  mkdir -p "$meta_dir"

  # 1. Fast path: dedicated lightweight pure-Python archive (a few KB)
  if fetch_optional "${BUNDLE_BASE}/ai-kit.tar.gz" 2>/dev/null | extract_tar_stream tar.gz "$meta_dir" 2>/dev/null; then
    local src_ai_kit=""
    if [ -d "${meta_dir}/ai_kit" ]; then
      src_ai_kit="${meta_dir}/ai_kit"
    elif [ -d "${meta_dir}/.bundle-meta/ai_kit" ]; then
      src_ai_kit="${meta_dir}/.bundle-meta/ai_kit"
    fi
    if [ -n "$src_ai_kit" ]; then
      rm -rf "${target_lib}/ai_kit"
      mkdir -p "$target_lib"
      mv "$src_ai_kit" "${target_lib}/ai_kit"
      write_ai_kit_wrappers "$target_bin"
      return 0
    fi
  fi

  # 2. Backwards-compatible fallback: extract ./.bundle-meta/ai_kit from slim x86_64 release bundle
  local exts=("tar.gz") ext extracted=0
  if [ "$HAS_ZSTD" -eq 1 ] || [ "$HAS_PY_ZSTD" -eq 1 ]; then
    exts=("tar.zst" "tar.gz")
  fi
  for ext in "${exts[@]}"; do
    if [ "$ext" = "tar.zst" ]; then
      if fetch "${BUNDLE_BASE}/slim-linux-x86_64.tar.zst" 2>/dev/null | { zstd_decompress_stdout 2>/dev/null | tar -xf - -C "$meta_dir" ./.bundle-meta/ai_kit 2>/dev/null && cat >/dev/null 2>&1 || true; }; then
        if [ -d "${meta_dir}/.bundle-meta/ai_kit" ]; then
          extracted=1
          break
        fi
      fi
    else
      if [ "$HAS_PIGZ" -eq 1 ]; then
        if fetch "${BUNDLE_BASE}/slim-linux-x86_64.tar.gz" 2>/dev/null | { pigz -d -c 2>/dev/null | tar -xf - -C "$meta_dir" ./.bundle-meta/ai_kit 2>/dev/null && cat >/dev/null 2>&1 || true; }; then
          if [ -d "${meta_dir}/.bundle-meta/ai_kit" ]; then
            extracted=1
            break
          fi
        fi
      else
        if fetch "${BUNDLE_BASE}/slim-linux-x86_64.tar.gz" 2>/dev/null | { tar -xzf - -C "$meta_dir" ./.bundle-meta/ai_kit 2>/dev/null && cat >/dev/null 2>&1 || true; }; then
          if [ -d "${meta_dir}/.bundle-meta/ai_kit" ]; then
            extracted=1
            break
          fi
        fi
      fi
    fi
  done
  if [ "$extracted" -eq 1 ] && [ -d "${meta_dir}/.bundle-meta/ai_kit" ]; then
    rm -rf "${target_lib}/ai_kit"
    mkdir -p "$target_lib"
    mv "${meta_dir}/.bundle-meta/ai_kit" "${target_lib}/ai_kit"
    write_ai_kit_wrappers "$target_bin"
    return 0
  fi
  return 1
}

install_custom_from_dir() {
  local src="$1" target_bin="${2:-$BIN_DIR}" target_lib="${3:-$LIB_DIR}" target_skill="${4:-$SKILL_DIR}"
  local installed_any=0
  mkdir -p "$target_bin" "$target_lib"

  if [ -d "${src}/bin" ]; then
    local f name
    for f in "${src}/bin/"*; do
      [ -f "$f" ] || continue
      name="$(basename "$f")"
      cp "$f" "${target_bin}/${name}"
      chmod +x "${target_bin}/${name}"
      installed_any=1
    done
  fi

  if [ -d "${src}/packages/ai-kit/src/ai_kit" ]; then
    rm -rf "${target_lib}/ai_kit"
    cp -R "${src}/packages/ai-kit/src/ai_kit" "${target_lib}/ai_kit"
    write_ai_kit_wrappers "$target_bin"
    installed_any=1
  elif [ -d "${src}/ai_kit" ]; then
    rm -rf "${target_lib}/ai_kit"
    cp -R "${src}/ai_kit" "${target_lib}/ai_kit"
    write_ai_kit_wrappers "$target_bin"
    installed_any=1
  elif [ -d "${LIB_DIR}/ai_kit" ]; then
    if [ "$target_lib" != "$LIB_DIR" ]; then
      rm -rf "${target_lib}/ai_kit"
      cp -R "${LIB_DIR}/ai_kit" "${target_lib}/ai_kit"
    fi
    write_ai_kit_wrappers "$target_bin"
    installed_any=1
  elif install_ai_kit_from_bundle_meta "$target_bin" "$target_lib"; then
    installed_any=1
  else
    echo "INFO: ai_kit source not present in ${REF}; skipped peek-data/diff-struct/fold-log." >&2
  fi

  if [ "$WITH_SKILL" -eq 1 ]; then
    local skill_src=""
    if [ -f "${src}/skills/cloud-token-tools/SKILL.md" ]; then
      skill_src="${src}/skills/cloud-token-tools/SKILL.md"
    elif [ -f "${src}/SKILL.md" ]; then
      skill_src="${src}/SKILL.md"
    fi
    if [ -n "$skill_src" ]; then
      mkdir -p "$target_skill"
      cp "$skill_src" "${target_skill}/SKILL.md"
      if [ "$target_skill" = "$SKILL_DIR" ]; then
        echo "Skill installed to ${SKILL_DIR}/SKILL.md"
      fi
    fi
  fi
  [ "$installed_any" -eq 1 ]
}

# Fetch custom Python helpers from lightweight custom-tools.tar.gz (when REF=main) or repo tarball
fetch_custom_helpers_into() {
  local target_bin="$1" target_lib="$2" target_skill="$3" marker_file="$4"
  local custom_src="${TMP_DIR}/custom_src"
  mkdir -p "$custom_src"

  if [ "$REF" = "main" ]; then
    if fetch_optional "${BUNDLE_BASE}/custom-tools.tar.gz" 2>/dev/null | extract_tar_stream tar.gz "$custom_src" 2>/dev/null; then
      if install_custom_from_dir "$custom_src" "$target_bin" "$target_lib" "$target_skill"; then
        : > "$marker_file"
        return 0
      fi
    fi
  fi

  local repo_dir="${TMP_DIR}/repo"
  mkdir -p "$repo_dir"
  if fetch "${GITHUB_BASE}/${REPO}/archive/${REF}.tar.gz" 2>/dev/null \
       | { if [ "$HAS_PIGZ" -eq 1 ]; then pigz -d -c 2>/dev/null | tar -xf - --strip-components=1 -C "$repo_dir" 2>/dev/null; else tar -xz --strip-components=1 -C "$repo_dir" 2>/dev/null; fi; }; then
    if install_custom_from_dir "$repo_dir" "$target_bin" "$target_lib" "$target_skill"; then
      : > "$marker_file"
      return 0
    fi
  fi
  return 1
}

commit_staged_custom() {
  local stage_root="$1"
  if [ -d "${stage_root}/bin" ]; then
    move_dir_contents_fast "${stage_root}/bin" "$BIN_DIR"
  fi
  if [ -d "${stage_root}/lib/ai_kit" ]; then
    rm -rf "${LIB_DIR}/ai_kit"
    mv "${stage_root}/lib/ai_kit" "${LIB_DIR}/ai_kit"
  fi
  if [ "$WITH_SKILL" -eq 1 ] && [ -f "${stage_root}/skill/SKILL.md" ]; then
    mkdir -p "$SKILL_DIR"
    mv -f "${stage_root}/skill/SKILL.md" "${SKILL_DIR}/SKILL.md"
    echo "Skill installed to ${SKILL_DIR}/SKILL.md"
  fi
}

CUSTOM_INSTALLED=0
if [ -n "$SCRIPT_DIR" ]; then
  if [ -d "${SCRIPT_DIR}/packages/ai-kit/src/ai_kit" ] || [ -d "${SCRIPT_DIR}/ai_kit" ]; then
    if install_custom_from_dir "$SCRIPT_DIR" "$BIN_DIR" "$LIB_DIR" "$SKILL_DIR"; then
      CUSTOM_INSTALLED=1
    fi
  elif [ -f "${SCRIPT_DIR}/bin/agct" ]; then
    mkdir -p "$BIN_DIR"
    cp "${SCRIPT_DIR}/bin/agct" "${BIN_DIR}/agct"
    chmod +x "${BIN_DIR}/agct"
  fi
fi

# Zero-dependency asset URL matchers (fast C tools first, Python only as fallback)
parse_asset_url_json() {
  local pattern="$1"
  if [ "$HAS_JQ" -eq 1 ]; then
    local jq_url
    jq_url="$(jq -r --arg re "$pattern" '.assets[]? | select(.name | test($re)) | .browser_download_url' 2>/dev/null | head -n 1 || true)"
    if [ -n "$jq_url" ]; then
      printf '%s\n' "$jq_url"
      return 0
    fi
    return 1
  fi

  local payload url name
  payload="$(cat)"
  while IFS= read -r url; do
    [ -n "$url" ] || continue
    name="${url##*/}"
    if grep -Eq "$pattern" <<< "$name"; then
      printf '%s\n' "$url"
      return 0
    fi
  done < <(printf '%s' "$payload" | grep -Eo '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]+"' | sed 's/.*"browser_download_url"[[:space:]]*:[[:space:]]*"//;s/"$//' || true)

  if [ "$HAS_PYTHON" -eq 1 ]; then
    printf '%s' "$payload" | "$PYTHON_BIN" -c "
import json, re, sys
data = json.load(sys.stdin)
pat = re.compile(sys.argv[1])
for a in data.get('assets', []):
    u = a.get('browser_download_url', '')
    if pat.search(a.get('name', '')):
        print(u)
        sys.exit(0)
sys.exit(1)
" "$pattern" 2>/dev/null
    return $?
  fi
  return 1
}

parse_asset_url_html() {
  local pattern="$1" href name
  while IFS= read -r href; do
    [ -n "$href" ] || continue
    name="${href##*/}"
    if grep -Eq "$pattern" <<< "$name"; then
      printf '%s%s\n' "$GITHUB_BASE" "$href"
      return 0
    fi
  done < <(grep -Eo 'href="/[^"]+/releases/download/[^"]+"' | sed 's/^href="//;s/"$//' || true)
  return 1
}

gh_latest_tag() {
  local repo="$1" loc="" tag=""
  # 1-RTT header-only redirect inspection (avoids downloading full release HTML page)
  loc="$(fetch_head_noredir "${GITHUB_BASE}/${repo}/releases/latest" 2>/dev/null \
    | tr -d '\r' \
    | awk 'tolower($1)=="location:" { print $2; exit }' || true)"
  if [ -z "$loc" ]; then
    loc="$(fetch -I -o /dev/null -w '%{url_effective}' "${GITHUB_BASE}/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -z "$loc" ]; then
    loc="$(fetch -o /dev/null -w '%{url_effective}' "${GITHUB_BASE}/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  loc="${loc%%\?*}"
  loc="${loc%/}"
  tag="${loc##*/}"
  if [ -n "$tag" ] && [ "$tag" != "latest" ]; then
    printf '%s\n' "$tag"
    return 0
  fi
  return 1
}

gh_latest_url() {
  local repo="$1" pattern="$2" known_tag="${3:-}" json="" tag html

  # Fast zero-quota path when caller already resolved the latest tag during update check
  if [ -n "$known_tag" ]; then
    html="$(fetch_text "${GITHUB_BASE}/${repo}/releases/expanded_assets/${known_tag}" 2>/dev/null || true)"
    if [ -n "$html" ]; then
      printf '%s' "$html" | parse_asset_url_html "$pattern" && return 0
    fi
  fi

  if [ "$HAS_GH_AUTH" -eq 1 ]; then
    local gh_jq_url=""
    gh_jq_url="$(PAT="$pattern" gh api "repos/${repo}/releases/latest" --jq '.assets[]? | select(.name | test(env.PAT)) | .browser_download_url' 2>/dev/null | head -n 1 || true)"
    if [ -n "$gh_jq_url" ]; then
      printf '%s\n' "$gh_jq_url"
      return 0
    fi
    json="$(gh api "repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -z "$json" ] && [ -n "${GITHUB_TOKEN:-}" ]; then
    json="$(fetch_text -H "Authorization: Bearer ${GITHUB_TOKEN}" "${GITHUB_API_BASE}/repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -n "$json" ]; then
    printf '%s' "$json" | parse_asset_url_json "$pattern" && return 0
  fi

  # Zero-API-quota fallback via header-only releases/latest redirect + expanded_assets HTML
  tag="${known_tag:-$(gh_latest_tag "$repo" || true)}"
  if [ -n "$tag" ]; then
    html="$(fetch_text "${GITHUB_BASE}/${repo}/releases/expanded_assets/${tag}" 2>/dev/null || true)"
    if [ -n "$html" ]; then
      printf '%s' "$html" | parse_asset_url_html "$pattern" && return 0
    fi
  fi

  # Final fallback: unauthenticated REST API
  json="$(fetch_text "${GITHUB_API_BASE}/repos/${repo}/releases/latest" 2>/dev/null || true)"
  [ -n "$json" ] || return 1
  printf '%s' "$json" | parse_asset_url_json "$pattern"
}

MANIFEST_FILE="${TMP_DIR}/urls.tsv"
MANIFEST_FETCHED=0
prefetch_manifest() {
  [ "$MANIFEST_FETCHED" -eq 0 ] || return 0
  MANIFEST_FETCHED=1
  if fetch_optional "${BUNDLE_BASE}/urls.tsv" -o "${MANIFEST_FILE}.tmp" 2>/dev/null; then
    mv -f "${MANIFEST_FILE}.tmp" "$MANIFEST_FILE" 2>/dev/null || true
  else
    rm -f "${MANIFEST_FILE}.tmp"
  fi
}

lookup_manifest_url() {
  local cmd="$1"
  [ -s "$MANIFEST_FILE" ] || return 1
  awk -F'\t' -v p="$PLATFORM_LABEL" -v c="$cmd" '$1 == p && $2 == c && $3 != "" { print $3; exit }' "$MANIFEST_FILE"
}

record_skip() {
  printf '%s\n' "$1" >> "${TMP_DIR}/skipped_tools"
}

TAGS_DIR="${TMP_DIR}/state_tags"
STATUS_DIR="${TMP_DIR}/state_status"
INSTALLED_TAGS_FILE="${BIN_DIR}/.installed-tags"
mkdir -p "$TAGS_DIR" "${STATUS_DIR}/added" "${STATUS_DIR}/updated" "${STATUS_DIR}/uptodate"

extract_tag_from_url() {
  local url="$1"
  case "$url" in
    */releases/download/*/*)
      local rest="${url#*/releases/download/}"
      printf '%s\n' "${rest%%/*}"
      ;;
    *) printf '%s\n' "$url" ;;
  esac
}

lookup_installed_tag() {
  local cmd="$1"
  [ -s "$INSTALLED_TAGS_FILE" ] || return 1
  awk -F'\t' -v c="$cmd" '$1 == c && $2 != "" { print $2; exit }' "$INSTALLED_TAGS_FILE"
}

record_installed_tag() {
  local cmd="$1" tag="$2"
  [ -n "$tag" ] || return 0
  printf '%s\n' "$tag" > "${TAGS_DIR}/${cmd}"
}

record_status() {
  local kind="$1" cmd="$2"
  : > "${STATUS_DIR}/${kind}/${cmd}"
}

is_managed_bin() {
  local cmd="$1"
  [ -e "${BIN_DIR}/${cmd}" ]
}

# Fast 1-RTT update check for an already-installed managed tool.
# Returns:
#   0 = up-to-date (caller should return 0 without downloading)
#   1 = update available (caller should download and replace; CHECKED_LATEST_TAG is set)
CHECKED_LATEST_TAG=""
needs_tool_update() {
  local cmd="$1" source="$2"
  CHECKED_LATEST_TAG=""
  [ "$SYNC_UPDATE" -eq 1 ] && [ "$FORCE" -eq 0 ] || return 0
  is_managed_bin "$cmd" || return 0

  local old_tag="" manifest_url="" latest_tag=""
  old_tag="$(lookup_installed_tag "$cmd" || true)"

  manifest_url="$(lookup_manifest_url "$cmd" || true)"
  if [ -n "$manifest_url" ]; then
    latest_tag="$(extract_tag_from_url "$manifest_url")"
  else
    case "$source" in
      https://*|http://*) latest_tag="$(extract_tag_from_url "$source")" ;;
      *) latest_tag="$(gh_latest_tag "$source" || true)" ;;
    esac
  fi

  # Network hiccup or unresolvable: keep existing working binary
  if [ -z "$latest_tag" ]; then
    record_status uptodate "$cmd"
    return 0
  fi

  # First run after upgrading installer: seed tag cache without redundant reinstall
  if [ -z "$old_tag" ]; then
    record_installed_tag "$cmd" "$latest_tag"
    record_status uptodate "$cmd"
    return 0
  fi

  if [ "$old_tag" = "$latest_tag" ]; then
    record_status uptodate "$cmd"
    return 0
  fi

  CHECKED_LATEST_TAG="$latest_tag"
  return 1
}

# Unified pre-install/update gate shared by all binary/JAR/JVM/JADX installers.
# Sets TOOL_ACTION ("added"|"updated") and returns 0 to proceed, 1 to skip.
TOOL_ACTION="added"
prepare_tool_action() {
  local cmd="$1" source="$2"
  TOOL_ACTION="added"
  CHECKED_LATEST_TAG=""
  if cmd_already_installed "$cmd"; then
    if [ "$SYNC_UPDATE" -eq 1 ] && is_managed_bin "$cmd"; then
      needs_tool_update "$cmd" "$source" && return 1
      TOOL_ACTION="updated"
      return 0
    fi
    return 1
  fi
  return 0
}

record_tool_result() {
  local cmd="$1" url="$2"
  record_installed_tag "$cmd" "${CHECKED_LATEST_TAG:-$(extract_tag_from_url "$url")}"
  record_status "$TOOL_ACTION" "$cmd"
}

merge_installed_tags() {
  [ -d "$TAGS_DIR" ] || return 0
  local merged="${TMP_DIR}/merged_tags.tsv"
  : > "$merged"
  awk -v out_dir="$TAGS_DIR" '
    BEGIN { OFS="\t" }
    FNR == 1 {
      n = split(FILENAME, parts, "/")
      cur = parts[n]
      if (cur != "" && cur != ".installed-tags") {
        seen[cur] = 1
        print cur, $0
        nextfile
      }
    }
    FNR >= 1 && NF >= 2 && !seen[$1] {
      seen[$1] = 1
      print $1, $2
    }
  ' "${TAGS_DIR}"/* "$INSTALLED_TAGS_FILE" 2>/dev/null | sort -u > "$merged" || true
  if [ -s "$merged" ]; then
    mv -f "$merged" "$INSTALLED_TAGS_FILE"
  fi
}

download_extract_and_install() {
  local cmd="$1" url="$2" bin_name="$3" work="$4"
  rm -rf "$work"
  mkdir -p "$work"

  case "$url" in
    *.tar.zst)
      [ "$HAS_ZSTD" -eq 1 ] || [ "$HAS_PY_ZSTD" -eq 1 ] || return 1
      fetch "$url" 2>/dev/null | extract_tar_stream tar.zst "$work" 2>/dev/null || return 1
      ;;
    *.tar.gz|*.tgz)
      fetch "$url" 2>/dev/null | extract_tar_stream tar.gz "$work" 2>/dev/null || return 1
      ;;
    *.tar.xz)
      fetch "$url" 2>/dev/null | extract_tar_stream tar.xz "$work" 2>/dev/null || return 1
      ;;
    *.gz)
      if [ "$HAS_PIGZ" -eq 1 ]; then
        fetch "$url" 2>/dev/null | pigz -d -c 2>/dev/null > "${work}/${bin_name}" || return 1
      else
        fetch "$url" 2>/dev/null | gzip -d -c 2>/dev/null > "${work}/${bin_name}" || return 1
      fi
      ;;
    *.zip)
      fetch "$url" -o "${work}/pkg.zip" || return 1
      if [ "$HAS_UNZIP" -eq 1 ]; then
        unzip -q -o "${work}/pkg.zip" -d "$work" || return 1
      elif [ "$HAS_PYTHON" -eq 1 ]; then
        "$PYTHON_BIN" -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "${work}/pkg.zip" "$work" || return 1
      else
        echo "WARN: neither unzip nor python3 available to extract ${cmd}" >&2
        return 2
      fi
      ;;
    *)
      fetch "$url" -o "${work}/${bin_name}" || return 1
      ;;
  esac

  local found
  found="$(find "$work" -type f -name "$bin_name" | head -n 1)"
  if [ -z "$found" ] && [ "$cmd" = "gdu" ]; then
    found="$(find "$work" -type f -name 'gdu_linux_*' | head -n 1)"
  fi
  [ -n "$found" ] || return 3
  chmod +x "$found"
  if ! bin_exec_ok "$found"; then
    return 4
  fi
  mv -f "$found" "${BIN_DIR}/${cmd}"
  chmod +x "${BIN_DIR}/${cmd}"
  if [ "$cmd" = "age" ]; then
    local keygen
    keygen="$(find "$work" -type f -name "age-keygen" | head -n 1)"
    if [ -n "$keygen" ]; then
      chmod +x "$keygen"
      if bin_exec_ok "$keygen"; then
        mv -f "$keygen" "${BIN_DIR}/age-keygen"
        chmod +x "${BIN_DIR}/age-keygen"
      fi
    fi
  fi
  return 0
}

install_bin() {
  local cmd="$1" source="$2" pattern="${3:-}" bin_name="${4:-$1}" fallback_pattern="${5:-}"
  prepare_tool_action "$cmd" "$source" || return 0

  local work="${TMP_DIR}/dl_${cmd}"
  local rc=0

  # 1. Fast path: try pre-resolved direct URL from urls.tsv manifest (zero GitHub API/HTML calls)
  case "$source" in
    https://*|http://*) ;;
    *)
      local manifest_url=""
      manifest_url="$(lookup_manifest_url "$cmd" || true)"
      if [ -n "$manifest_url" ]; then
        if download_extract_and_install "$cmd" "$manifest_url" "$bin_name" "$work" 2>/dev/null; then
          record_tool_result "$cmd" "$manifest_url"
          return 0
        fi
      fi
      ;;
  esac

  # 2. Standard path: direct URL or resolve latest release asset (reusing CHECKED_LATEST_TAG when set)
  local url=""
  case "$source" in
    https://*|http://*) url="$source" ;;
    *)
      if [ -n "$pattern" ]; then
        url="$(gh_latest_url "$source" "$pattern" "$CHECKED_LATEST_TAG" || true)"
      fi
      if [ -z "$url" ] && [ -n "$fallback_pattern" ]; then
        url="$(gh_latest_url "$source" "$fallback_pattern" "$CHECKED_LATEST_TAG" || true)"
      fi
      if [ -z "$url" ]; then
        echo "WARN: failed to resolve ${cmd} (${source}) for ${PLATFORM_LABEL}" >&2
        record_skip "$cmd"
        return 0
      fi
      ;;
  esac

  download_extract_and_install "$cmd" "$url" "$bin_name" "$work" || rc=$?
  case "$rc" in
    0) record_tool_result "$cmd" "$url" ;;
    2) record_skip "$cmd" ;;
    3)
      echo "WARN: binary ${bin_name} not found in archive for ${cmd}" >&2
      record_skip "$cmd"
      ;;
    4)
      echo "WARN: downloaded binary for ${cmd} is not runnable on ${PLATFORM_LABEL}; skipping." >&2
      record_skip "$cmd"
      ;;
    *)
      echo "WARN: failed to download/extract ${cmd}" >&2
      record_skip "$cmd"
      ;;
  esac
}

# Portable JAR wrapper installer (bundletool, apktool, uber-apk-signer)
install_jar_tool() {
  local cmd="$1" source="$2" pattern="$3"
  prepare_tool_action "$cmd" "$source" || return 0

  local url=""
  url="$(lookup_manifest_url "$cmd" || true)"
  if [ -z "$url" ]; then
    case "$source" in
      https://*|http://*) url="$source" ;;
      *) url="$(gh_latest_url "$source" "$pattern" "$CHECKED_LATEST_TAG" || true)" ;;
    esac
  fi
  if [ -z "$url" ]; then
    echo "WARN: failed to resolve ${cmd} (${source}) for ${PLATFORM_LABEL}" >&2
    record_skip "$cmd"
    return 0
  fi

  mkdir -p "$JAR_DIR"
  local tmp_jar="${TMP_DIR}/${cmd}.jar"
  if ! fetch "$url" -o "$tmp_jar" 2>/dev/null || [ ! -s "$tmp_jar" ]; then
    echo "WARN: failed to download JAR for ${cmd}" >&2
    record_skip "$cmd"
    return 0
  fi

  mv -f "$tmp_jar" "${JAR_DIR}/${cmd}.jar"
  cat > "${BIN_DIR}/${cmd}" <<EOF
#!/usr/bin/env bash
set -euo pipefail
if ! command -v java >/dev/null 2>&1; then
  echo "ERROR: java is required to run ${cmd}. Install OpenJDK (e.g. pkg install openjdk-21 or apt install openjdk-21-jre-headless)." >&2
  exit 2
fi
_self="\$(readlink -f "\$0" 2>/dev/null || printf '%s' "\$0")"
_here="\$(cd "\$(dirname "\$_self")" && pwd)"
_jar="\${_here}/../lib/jars/${cmd}.jar"
[ -f "\$_jar" ] || _jar="${JAR_DIR}/${cmd}.jar"
exec java -jar "\$_jar" "\$@"
EOF
  chmod +x "${BIN_DIR}/${cmd}"
  record_tool_result "$cmd" "$url"
}

# Architecture-independent executable JVM script binary (e.g. ktlint)
install_jvm_script_bin() {
  local cmd="$1" source="$2" pattern="$3"
  prepare_tool_action "$cmd" "$source" || return 0

  local url=""
  url="$(lookup_manifest_url "$cmd" || true)"
  if [ -z "$url" ]; then
    case "$source" in
      https://*|http://*) url="$source" ;;
      *) url="$(gh_latest_url "$source" "$pattern" "$CHECKED_LATEST_TAG" || true)" ;;
    esac
  fi
  if [ -z "$url" ]; then
    echo "WARN: failed to resolve ${cmd} (${source}) for ${PLATFORM_LABEL}" >&2
    record_skip "$cmd"
    return 0
  fi

  local tmp_bin="${TMP_DIR}/${cmd}.bin"
  if ! fetch "$url" -o "$tmp_bin" 2>/dev/null || [ ! -s "$tmp_bin" ]; then
    echo "WARN: failed to download ${cmd}" >&2
    record_skip "$cmd"
    return 0
  fi

  chmod +x "$tmp_bin"
  mv -f "$tmp_bin" "${BIN_DIR}/${cmd}"
  record_tool_result "$cmd" "$url"
}

# Install JADX CLI distribution zip into lib/jadx with portable symlink in BIN_DIR
install_jadx() {
  local source="$1" pattern="$2"
  prepare_tool_action "jadx" "$source" || return 0

  local url=""
  url="$(lookup_manifest_url "jadx" || true)"
  if [ -z "$url" ]; then
    url="$(gh_latest_url "$source" "$pattern" "$CHECKED_LATEST_TAG" || true)"
  fi
  if [ -z "$url" ]; then
    echo "WARN: failed to resolve jadx (${source}) for ${PLATFORM_LABEL}" >&2
    record_skip "jadx"
    return 0
  fi

  local work="${TMP_DIR}/dl_jadx"
  rm -rf "$work"
  mkdir -p "${work}/out"
  if ! fetch "$url" -o "${work}/jadx.zip" 2>/dev/null; then
    echo "WARN: failed to download jadx" >&2
    record_skip "jadx"
    return 0
  fi

  if [ "$HAS_UNZIP" -eq 1 ]; then
    unzip -q -o "${work}/jadx.zip" -d "${work}/out" 2>/dev/null || { record_skip "jadx"; return 0; }
  elif [ "$HAS_PYTHON" -eq 1 ]; then
    "$PYTHON_BIN" -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "${work}/jadx.zip" "${work}/out" 2>/dev/null || { record_skip "jadx"; return 0; }
  else
    echo "WARN: neither unzip nor python3 available to extract jadx" >&2
    record_skip "jadx"
    return 0
  fi

  local jadx_bin=""
  jadx_bin="$(find "${work}/out" -type f -path '*/bin/jadx' | head -n 1 || true)"
  if [ -z "$jadx_bin" ]; then
    echo "WARN: jadx launcher not found in archive" >&2
    record_skip "jadx"
    return 0
  fi

  local jadx_root
  jadx_root="$(dirname "$(dirname "$jadx_bin")")"
  rm -rf "$JADX_DIR"
  mkdir -p "$(dirname "$JADX_DIR")"
  mv "$jadx_root" "$JADX_DIR"
  chmod +x "${JADX_DIR}/bin/jadx"
  ln -sf "../lib/jadx/bin/jadx" "${BIN_DIR}/jadx"
  record_tool_result "jadx" "$url"
}

# Install Google Android Platform-Tools (adb & fastboot) on Linux x86_64
install_android_platform_tools() {
  if cmd_already_installed "adb"; then
    return 0
  fi

  local url=""
  url="$(lookup_manifest_url "adb" || true)"
  if [ -z "$url" ]; then
    url="https://dl.google.com/android/repository/platform-tools-latest-linux.zip"
  fi

  local work="${TMP_DIR}/dl_platform_tools"
  rm -rf "$work"
  mkdir -p "$work"
  if ! fetch "$url" -o "${work}/platform-tools.zip" 2>/dev/null; then
    echo "WARN: failed to download Android platform-tools (adb)" >&2
    record_skip "adb"
    return 0
  fi

  if [ "$HAS_UNZIP" -eq 1 ]; then
    unzip -q -o "${work}/platform-tools.zip" -d "$work" 2>/dev/null || { record_skip "adb"; return 0; }
  elif [ "$HAS_PYTHON" -eq 1 ]; then
    "$PYTHON_BIN" -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "${work}/platform-tools.zip" "$work" 2>/dev/null || { record_skip "adb"; return 0; }
  else
    echo "WARN: neither unzip nor python3 available to extract Android platform-tools" >&2
    record_skip "adb"
    return 0
  fi

  if [ ! -f "${work}/platform-tools/adb" ]; then
    echo "WARN: adb binary not found in platform-tools archive" >&2
    record_skip "adb"
    return 0
  fi

  chmod +x "${work}/platform-tools/adb"
  [ -f "${work}/platform-tools/fastboot" ] && chmod +x "${work}/platform-tools/fastboot"
  if ! bin_exec_ok "${work}/platform-tools/adb"; then
    echo "WARN: downloaded adb binary is not runnable on ${PLATFORM_LABEL}; skipping." >&2
    record_skip "adb"
    return 0
  fi

  rm -rf "$PLATFORM_TOOLS_DIR"
  mkdir -p "$(dirname "$PLATFORM_TOOLS_DIR")"
  mv "${work}/platform-tools" "$PLATFORM_TOOLS_DIR"
  ln -sf "../lib/android-platform-tools/adb" "${BIN_DIR}/adb"
  if [ -x "${PLATFORM_TOOLS_DIR}/fastboot" ]; then
    ln -sf "../lib/android-platform-tools/fastboot" "${BIN_DIR}/fastboot"
  fi
}

# Download and verify optional zstd binary from bundles-latest ONLY when listed in SHA256SUMS.txt
# (avoids a wasted 404 round-trip on releases that do not ship zstd yet).
try_bootstrap_release_zstd() {
  if [ "$HAS_ZSTD" -eq 1 ] || [ "$HAS_PY_ZSTD" -eq 1 ]; then
    return 0
  fi
  [ "$NO_VERIFY" -eq 0 ] && [ "$HAS_SHA256SUM" -eq 1 ] || return 1

  if [ -n "${SUMS_PID:-}" ]; then
    wait "$SUMS_PID" 2>/dev/null || true
    SUMS_PID=""
  fi
  local zstd_asset="zstd-${PLATFORM_LABEL}"
  local exp_zstd=""
  exp_zstd="$(lookup_expected_sha256 "$SUMS_FILE" "$zstd_asset" || true)"
  [ -n "$exp_zstd" ] || return 1

  local zstd_cand="${TMP_DIR}/bootstrap_zstd"
  if fetch_optional "${BUNDLE_BASE}/${zstd_asset}" -o "$zstd_cand" 2>/dev/null && [ -s "$zstd_cand" ]; then
    local act_zstd
    act_zstd="$(sha256sum "$zstd_cand" 2>/dev/null | awk '{print tolower($1)}' || true)"
    if [ -n "$act_zstd" ] && [ "$act_zstd" = "$exp_zstd" ]; then
      chmod +x "$zstd_cand"
      if bin_exec_ok "$zstd_cand"; then
        ZSTD_BIN="$zstd_cand"
        HAS_ZSTD=1
        if "$ZSTD_BIN" -d -T0 -q -c /dev/null >/dev/null 2>&1; then
          ZSTD_MT_FLAG="-T0"
        fi
        return 0
      fi
    fi
  fi
  rm -f "$zstd_cand"
  return 1
}

# Fetch static musl ouch into bootstrap_ouch dir and write its resolved binary path to result_file.
# Designed to run in the background overlapped with the 420MB .tar.zst Range download.
bootstrap_ouch_to_file() {
  local result_file="$1"
  rm -f "$result_file"
  local ouch_pattern=""
  case "$ARCH_NORM" in
    x86_64)  ouch_pattern='ouch-x86_64-unknown-linux-musl\.tar\.gz$' ;;
    aarch64) ouch_pattern='ouch-aarch64-unknown-linux-musl\.tar\.gz$' ;;
    *) return 1 ;;
  esac
  local ouch_url=""
  ouch_url="$(gh_latest_url "ouch-org/ouch" "$ouch_pattern" 2>/dev/null || true)"
  [ -n "$ouch_url" ] || return 1
  local ouch_work="${TMP_DIR}/bootstrap_ouch"
  rm -rf "$ouch_work"
  mkdir -p "$ouch_work"
  if fetch_optional "$ouch_url" 2>/dev/null | extract_tar_stream tar.gz "$ouch_work" 2>/dev/null; then
    local ouch_found=""
    ouch_found="$(find "$ouch_work" -type f -name "ouch" | head -n 1 || true)"
    if [ -n "$ouch_found" ]; then
      chmod +x "$ouch_found"
      if bin_exec_ok "$ouch_found"; then
        printf '%s\n' "$ouch_found" > "$result_file"
        return 0
      fi
    fi
  fi
  rm -rf "$ouch_work"
  return 1
}

# Resolve redirects once and probe Accept-Ranges: bytes + Content-Length for parallel Range download.
# Prints "<total_bytes>\t<effective_url>" on stdout when Range parallel download is usable.
probe_range_download() {
  local url="$1" min_bytes="${2:-16777216}"
  local hdrs="${TMP_DIR}/range_probe.hdrs"
  local eff_url=""
  local -a args=(-fsSLI --retry 2 --retry-delay 1 --retry-connrefused --connect-timeout 8 --speed-time 15 --speed-limit 10240 -D "$hdrs" -o /dev/null -w '%{url_effective}')
  if [ -n "${CURL_USER_AGENT:-}" ]; then
    args+=(-A "$CURL_USER_AGENT")
  fi
  eff_url="$(curl "${args[@]}" "$url" 2>/dev/null || true)"
  [ -n "$eff_url" ] && [ -s "$hdrs" ] || { rm -f "$hdrs"; return 1; }

  local parsed
  parsed="$(awk '
    { gsub(/\r/, "") }
    /^HTTP\// { status = $2; cl = ""; ar = ""; next }
    tolower($1) == "content-length:" { cl = $2 }
    tolower($1) == "accept-ranges:"  { ar = tolower($2) }
    END { if (status == 200 && ar == "bytes" && cl ~ /^[0-9]+$/) print cl }
  ' "$hdrs")"
  rm -f "$hdrs"

  case "$parsed" in
    ''|*[!0-9]*) return 1 ;;
  esac
  if [ "$parsed" -lt "$min_bytes" ]; then
    return 1
  fi
  printf '%s\t%s\n' "$parsed" "$eff_url"
}

# Download a URL in parallel byte-range chunks into parts_dir with fail-fast abort and single-fork size verification.
# Outputs the ordered list of part paths (one per line) on stdout on success.
range_download_parts() {
  local eff_url="$1" total_bytes="$2" jobs="$3" parts_dir="$4"
  rm -rf "$parts_dir"
  mkdir -p "$parts_dir"

  local chunk=$(( (total_bytes + jobs - 1) / jobs ))
  local -a pids=() parts=() expected_sizes=()
  local i=0 start end part_file

  while [ "$i" -lt "$jobs" ]; do
    start=$(( i * chunk ))
    [ "$start" -lt "$total_bytes" ] || break
    end=$(( start + chunk - 1 ))
    [ "$end" -ge "$total_bytes" ] && end=$(( total_bytes - 1 ))
    part_file="$(printf '%s/part.%02d' "$parts_dir" "$i")"
    parts+=("$part_file")
    expected_sizes+=("$(( end - start + 1 ))")
    (
      local -a cargs=(-fsSL --retry 3 --retry-delay 1 --retry-connrefused --connect-timeout 8 --speed-time 15 --speed-limit 10240 -r "${start}-${end}" -o "$part_file")
      if [ -n "${CURL_USER_AGENT:-}" ]; then
        cargs+=(-A "$CURL_USER_AGENT")
      fi
      curl "${cargs[@]}" "$eff_url" 2>/dev/null
    ) &
    pids+=($!)
    i=$(( i + 1 ))
  done

  local failed=0 idx=0 p
  if [ "${BASH_VERSINFO[0]:-0}" -gt 4 ] || { [ "${BASH_VERSINFO[0]:-0}" -eq 4 ] && [ "${BASH_VERSINFO[1]:-0}" -ge 3 ]; }; then
    local remaining="${#pids[@]}"
    while [ "$remaining" -gt 0 ]; do
      if ! wait -n 2>/dev/null; then
        failed=1
        for p in "${pids[@]}"; do
          kill "$p" 2>/dev/null || true
        done
        break
      fi
      remaining=$(( remaining - 1 ))
    done
    if [ "$failed" -ne 0 ]; then
      wait "${pids[@]}" 2>/dev/null || true
    fi
  else
    for idx in "${!pids[@]}"; do
      if ! wait "${pids[$idx]}" 2>/dev/null; then
        failed=1
      fi
    done
  fi

  if [ "$failed" -eq 0 ]; then
    if [ "$HAS_GNU_STAT" -eq 1 ]; then
      local -a actual_sizes=()
      local sz_out
      sz_out="$(stat -c '%s' "${parts[@]}" 2>/dev/null || true)"
      while IFS= read -r _sz; do
        [ -n "$_sz" ] && actual_sizes+=("$_sz")
      done <<< "$sz_out"
      if [ "${#actual_sizes[@]}" -ne "${#expected_sizes[@]}" ]; then
        failed=1
      else
        for idx in "${!expected_sizes[@]}"; do
          if [ "${actual_sizes[$idx]}" != "${expected_sizes[$idx]}" ]; then
            failed=1
            break
          fi
        done
      fi
    else
      local actual_size
      for idx in "${!parts[@]}"; do
        if [ ! -f "${parts[$idx]}" ]; then
          failed=1
          break
        fi
        actual_size="$(wc -c < "${parts[$idx]}" | tr -d '[:space:]')"
        if [ "$actual_size" != "${expected_sizes[$idx]}" ]; then
          failed=1
          break
        fi
      done
    fi
  fi
  if [ "$failed" -ne 0 ]; then
    rm -rf "$parts_dir"
    return 1
  fi
  printf '%s\n' "${parts[@]}"
}

# Single-pass streaming bundle download + concurrent SHA256 calculation into atomic staging dir
stream_and_extract_verified() {
  local url="$1" ext="$2" dest="$3" hash_out="$4"
  local hash_fifo="${TMP_DIR}/bundle_hash_${ext}.fifo"
  rm -f "$hash_fifo" "$hash_out"

  if [ "$HAS_TEE" -eq 1 ] && mkfifo "$hash_fifo" 2>/dev/null; then
    sha256sum < "$hash_fifo" > "$hash_out" &
    local hash_pid=$!
    local ok=0
    if fetch "$url" 2>/dev/null | tee "$hash_fifo" | extract_tar_stream_drain "$ext" "$dest" 2>/dev/null; then
      ok=1
    fi
    wait "$hash_pid" 2>/dev/null || true
    rm -f "$hash_fifo"
    [ "$ok" -eq 1 ] && [ -s "$hash_out" ]
    return $?
  fi

  # Fallback when tee/mkfifo is unavailable
  local archive="${TMP_DIR}/bundle.${ext}"
  fetch "$url" -o "$archive" 2>/dev/null || return 1
  sha256sum "$archive" > "$hash_out" || return 1
  extract_tar_stream "$ext" "$dest" < "$archive" 2>/dev/null
}

lookup_expected_sha256() {
  local sums_file="$1" bundle_name="$2"
  [ -s "$sums_file" ] || return 1
  awk -v name="$bundle_name" '$2 == name || $2 == ("*" name) { print tolower($1); exit }' "$sums_file"
}

wait_sums_file() {
  if [ -n "${SUMS_PID:-}" ]; then
    wait "$SUMS_PID" 2>/dev/null || true
    SUMS_PID=""
  fi
}

verify_sha256_file_matches() {
  local hash_out="$1" expected="$2" actual=""
  [ -n "$expected" ] && [ -s "$hash_out" ] || return 1
  read -r actual _ < "$hash_out" || return 1
  [ "${actual,,}" = "$expected" ]
}

stop_ouch_bootstrap() {
  if [ -n "${OUCH_BOOT_PID:-}" ]; then
    kill "$OUCH_BOOT_PID" 2>/dev/null || true
    wait "$OUCH_BOOT_PID" 2>/dev/null || true
    OUCH_BOOT_PID=""
  fi
}

finalize_bundle_dir() {
  local src_dir="$1" is_staged="$2"
  if [ -d "${src_dir}/.bundle-meta" ]; then
    if [ "$CUSTOM_INSTALLED" -eq 0 ] && [ "$REF" = "main" ]; then
      local agct_fin=""
      if [ -f "${src_dir}/agct" ]; then
        agct_fin="${src_dir}/agct"
      elif [ -f "${BIN_DIR}/agct" ]; then
        agct_fin="${BIN_DIR}/agct"
      elif command -v agct >/dev/null 2>&1; then
        agct_fin="$(command -v agct)"
      fi
      local fin_out=""
      if [ -n "$agct_fin" ] && [ "${HAS_PYTHON:-0}" -eq 1 ]; then
        local -a fin_args=(finalize --bin-dir "$src_dir" --lib-dir "$LIB_DIR" --skill-dir "$SKILL_DIR")
        [ "$WITH_SKILL" -eq 1 ] && fin_args+=(--with-skill)
        if fin_out="$("$PYTHON_BIN" "$agct_fin" "${fin_args[@]}" 2>/dev/null || true)" && [ -n "$fin_out" ]; then
          case "$fin_out" in *"ai_kit=moved"*) CUSTOM_INSTALLED=1 ;; esac
          case "$fin_out" in *"skill=installed"*) echo "Skill installed to ${SKILL_DIR}/SKILL.md" ;; esac
        fi
      fi
      if [ -d "${src_dir}/.bundle-meta" ]; then
        if [ -d "${src_dir}/.bundle-meta/ai_kit" ]; then
          rm -rf "${LIB_DIR}/ai_kit"
          mv "${src_dir}/.bundle-meta/ai_kit" "${LIB_DIR}/ai_kit"
          # Only rewrite wrappers if bundled wrappers lack portable relative lookup
          if ! ai_kit_wrappers_portable "$src_dir"; then
            write_ai_kit_wrappers "$src_dir"
          fi
          CUSTOM_INSTALLED=1
        fi
        if [ "$WITH_SKILL" -eq 1 ] && [ -f "${src_dir}/.bundle-meta/SKILL.md" ]; then
          mkdir -p "$SKILL_DIR"
          mv "${src_dir}/.bundle-meta/SKILL.md" "${SKILL_DIR}/SKILL.md"
          echo "Skill installed to ${SKILL_DIR}/SKILL.md"
        fi
      fi
    fi
    rm -rf "${src_dir}/.bundle-meta"
  fi

  ensure_dir_executables "$src_dir"

  if [ "$is_staged" -eq 1 ]; then
    move_dir_contents_fast "$src_dir" "$BIN_DIR"
    rm -rf "$src_dir"
    STAGING_DIR=""
  fi
}

# TypeScript / Node CLI tools (user-prefix on Linux to avoid global /usr/local EACCES in AI Studio & sandboxes)
# Supports early background launch with isolated log/skipped/warn files so npm latency hides behind bundle download.
NPM_PID=""
NPM_STARTED=0
NPM_TARGETS=()
NPM_PKGS=()
NPM_LOG="${TMP_DIR}/npm_install.log"
NPM_WARN_LOG="${TMP_DIR}/npm_warn.log"
NPM_SKIPPED_FILE="${TMP_DIR}/npm_skipped_tools"

plan_npm_cli_tools() {
  NPM_PKGS=()
  NPM_TARGETS=()
  local cmds=("tsc" "tsx" "eslint" "taze" "serwist") cmd pkg
  for cmd in "${cmds[@]}"; do
    should_install "$cmd" "full" || continue
    if cmd_already_installed "$cmd"; then
      [ "$SYNC_UPDATE" -eq 1 ] && : > "${STATUS_DIR}/uptodate/${cmd}"
      continue
    fi
    case "$cmd" in
      tsc)     pkg="typescript" ;;
      tsx)     pkg="tsx" ;;
      eslint)  pkg="eslint" ;;
      taze)    pkg="taze" ;;
      serwist) pkg="@serwist/cli" ;;
      *)       continue ;;
    esac
    NPM_PKGS+=("$pkg")
    NPM_TARGETS+=("$cmd")
  done
}

run_npm_cli_install() {
  local npm_prefix=""
  local -a npm_args=(install -g)
  if [ "$IS_ANDROID" -eq 0 ]; then
    if [ "$BIN_DIR" != "${BIN_DIR%/bin}" ]; then
      npm_prefix="${BIN_DIR%/bin}"
    else
      npm_prefix="${HOME}/.local"
    fi
    mkdir -p "$npm_prefix"
    npm_args+=(--prefix "$npm_prefix")
  fi
  npm_args+=(--no-audit --no-fund --prefer-offline --loglevel=error --progress=false "${NPM_PKGS[@]}")

  if [ -n "$npm_prefix" ]; then
    printf 'INFO: installing Node/TypeScript CLIs into %s: %s\n' "$npm_prefix" "${NPM_PKGS[*]}" >> "$NPM_WARN_LOG"
  else
    printf 'INFO: installing Node/TypeScript CLIs via npm: %s\n' "${NPM_PKGS[*]}" >> "$NPM_WARN_LOG"
  fi
  if npm "${npm_args[@]}" >"$NPM_LOG" 2>&1; then
    if [ "$IS_ANDROID" -eq 1 ] && command -v agy-fix-paths >/dev/null 2>&1; then
      agy-fix-paths >/dev/null 2>&1 || true
    fi
    local cmd
    for cmd in "${NPM_TARGETS[@]}"; do
      if [ -x "${BIN_DIR}/${cmd}" ] || command -v "$cmd" >/dev/null 2>&1; then
        : > "${STATUS_DIR}/added/${cmd}"
      fi
    done
  else
    local reason=""
    reason="$(grep -E 'npm (ERR!|error)' "$NPM_LOG" 2>/dev/null | tail -n 1 || true)"
    [ -z "$reason" ] && reason="$(grep -v '^[[:space:]]*$' "$NPM_LOG" 2>/dev/null | tail -n 1 || true)"
    if [ -n "$reason" ]; then
      printf 'WARN: npm install failed (%s): %s\n' "${NPM_PKGS[*]}" "$reason" >> "$NPM_WARN_LOG"
    else
      printf 'WARN: npm install failed (%s)\n' "${NPM_PKGS[*]}" >> "$NPM_WARN_LOG"
    fi
    local cmd
    for cmd in "${NPM_TARGETS[@]}"; do
      printf '%s (npm install failed)\n' "$cmd" >> "$NPM_SKIPPED_FILE"
    done
  fi
}

start_npm_cli_tools_early() {
  [ "$NPM_STARTED" -eq 0 ] || return 0
  plan_npm_cli_tools
  [ "${#NPM_PKGS[@]}" -gt 0 ] || { NPM_STARTED=1; return 0; }
  if [ "$NO_NPM" -eq 1 ]; then
    local cmd
    for cmd in "${NPM_TARGETS[@]}"; do
      printf '%s (skipped via --no-npm)\n' "$cmd" >> "${TMP_DIR}/skipped_tools"
    done
    NPM_STARTED=1
    return 0
  fi
  # If npm is not available yet (e.g. Android pkg installing nodejs), defer until after waits
  if ! command -v npm >/dev/null 2>&1; then
    return 0
  fi
  : > "$NPM_WARN_LOG"
  : > "$NPM_SKIPPED_FILE"
  run_npm_cli_install &
  NPM_PID=$!
  NPM_STARTED=1
}

wait_or_run_npm_cli_tools() {
  if [ -n "$NPM_PID" ]; then
    wait "$NPM_PID" 2>/dev/null || true
    NPM_PID=""
    hash -r
  elif [ "$NPM_STARTED" -eq 0 ]; then
    plan_npm_cli_tools
    if [ "${#NPM_PKGS[@]}" -gt 0 ]; then
      if [ "$NO_NPM" -eq 1 ]; then
        local cmd
        for cmd in "${NPM_TARGETS[@]}"; do
          printf '%s (skipped via --no-npm)\n' "$cmd" >> "${TMP_DIR}/skipped_tools"
        done
      elif ! command -v npm >/dev/null 2>&1; then
        local cmd
        for cmd in "${NPM_TARGETS[@]}"; do
          printf '%s (npm not found)\n' "$cmd" >> "${TMP_DIR}/skipped_tools"
        done
      else
        : > "$NPM_WARN_LOG"
        : > "$NPM_SKIPPED_FILE"
        run_npm_cli_install
        hash -r
      fi
    fi
    NPM_STARTED=1
  fi

  if [ -s "$NPM_WARN_LOG" ]; then
    cat "$NPM_WARN_LOG" >&2
  fi
  if [ -s "$NPM_SKIPPED_FILE" ]; then
    cat "$NPM_SKIPPED_FILE" >> "${TMP_DIR}/skipped_tools"
  fi
}

# Launch npm CLI install in background immediately so its network/resolve time hides behind bundle work
start_npm_cli_tools_early

# Prebuilt bundle fast-path:
#   - Linux x86_64: bootstrap zstd/ouch if missing, fetch SHA256SUMS + Range parallel download .tar.zst
#   - Linux aarch64 (or Android with --no-pkg): auto-probe SHA256SUMS.txt once; if a matching bundle exists, use it
BUNDLE_INSTALLED=0
SUMS_FILE="${TMP_DIR}/SHA256SUMS.txt"
SUMS_PID=""

if [ "$USE_BUNDLE" -eq 1 ] && [ "$SYNC_UPDATE" -eq 0 ]; then
  if [ "$IS_ANDROID" -eq 1 ] && [ "$HAS_PKG" -eq 1 ] && [ "$NO_PKG" -eq 0 ]; then
    echo "INFO: detected ${PLATFORM_LABEL} (Bionic); using native pkg + static/musl ARM64 path." >&2
    USE_BUNDLE=0
  elif [ "$ARCH_NORM" != "x86_64" ]; then
    # Check once whether a prebuilt bundle for this platform is published in BUNDLE_TAG
    if fetch_optional "${BUNDLE_BASE}/SHA256SUMS.txt" -o "$SUMS_FILE" 2>/dev/null \
         && grep -qE "[[:space:]]+\*?${MODE}-${PLATFORM_LABEL}\.tar\.(zst|gz)$" "$SUMS_FILE"; then
      : # Matching prebuilt bundle exists; proceed on bundle fast-path
    else
      if [ "$IS_ANDROID" -eq 1 ]; then
        echo "INFO: detected ${PLATFORM_LABEL} (Bionic); using static/musl ARM64 path." >&2
      else
        echo "INFO: prebuilt bundles require Linux x86_64 (detected ${PLATFORM_LABEL}); using upstream ${ARCH_NORM} downloads." >&2
      fi
      USE_BUNDLE=0
    fi
  fi
fi

if [ "$USE_BUNDLE" -eq 1 ] && [ "$SYNC_UPDATE" -eq 0 ]; then
  if [ "$NO_VERIFY" -eq 0 ] && [ "$HAS_SHA256SUM" -eq 1 ] && [ ! -s "$SUMS_FILE" ]; then
    fetch "${BUNDLE_BASE}/SHA256SUMS.txt" -o "$SUMS_FILE" 2>/dev/null &
    SUMS_PID=$!
  fi

  # Zero-wait parallel bootstrap:
  #   - When zstd/pyzstd/ouch are missing in --full Range mode, kick off ouch download in the background
  #     RIGHT NOW so it overlaps completely with probing & downloading the 420MB .tar.zst bundle.
  #   - Checking SHA256SUMS.txt avoids a wasted 404 round-trip when zstd is not published in bundles-latest.
  OUCH_BOOT_PID=""
  OUCH_BOOT_FILE="${TMP_DIR}/boot_ouch_path"
  WILL_TRY_ZST_WITH_BOOT=0
  if [ "$HAS_ZSTD" -eq 0 ] && [ "$HAS_PY_ZSTD" -eq 0 ] && [ "$HAS_OUCH" -eq 0 ] && [ "$MODE" = "full" ] && [ "$RANGE_JOBS" -gt 1 ]; then
    bootstrap_ouch_to_file "$OUCH_BOOT_FILE" &
    OUCH_BOOT_PID=$!
    WILL_TRY_ZST_WITH_BOOT=1
  fi

  EXTS=("tar.gz")
  if [ "$HAS_ZSTD" -eq 1 ] || [ "$HAS_PY_ZSTD" -eq 1 ] || [ "$HAS_OUCH" -eq 1 ] || [ "$WILL_TRY_ZST_WITH_BOOT" -eq 1 ]; then
    EXTS=("tar.zst" "tar.gz")
  fi

  for ext in "${EXTS[@]}"; do
    BUNDLE_NAME="${MODE}-${PLATFORM_LABEL}.${ext}"
    BUNDLE_URL="${BUNDLE_BASE}/${BUNDLE_NAME}"

    # 0. Prefer battle-tested aria2c multi-connection downloader when installed on host
    if [ "$HAS_ARIA2C" -eq 1 ] && [ "$RANGE_JOBS" -gt 1 ]; then
      ARIA_DIR="${TMP_DIR}/aria2c_${ext}"
      rm -rf "$ARIA_DIR"
      mkdir -p "$ARIA_DIR"
      ARIA_ARCHIVE="${ARIA_DIR}/${BUNDLE_NAME}"
      if aria2c -x "$RANGE_JOBS" -s "$RANGE_JOBS" -k 1M \
           --allow-overwrite=true --auto-file-renaming=false --file-allocation=none \
           --connect-timeout=8 --timeout=20 --max-tries=3 \
           --console-log-level=error --summary-interval=0 \
           -d "$ARIA_DIR" -o "$BUNDLE_NAME" -- "$BUNDLE_URL" >/dev/null 2>&1 && [ -s "$ARIA_ARCHIVE" ]; then
        NEED_FILE_FOR_OUCH=0
        if [ "$ext" = "tar.zst" ] && [ "$HAS_ZSTD" -eq 0 ] && [ "$HAS_PY_ZSTD" -eq 0 ]; then
          if try_bootstrap_release_zstd; then
            stop_ouch_bootstrap
          else
            if [ -n "$OUCH_BOOT_PID" ]; then
              wait "$OUCH_BOOT_PID" 2>/dev/null || true
              OUCH_BOOT_PID=""
              if [ -s "$OUCH_BOOT_FILE" ]; then
                read -r OUCH_BIN < "$OUCH_BOOT_FILE" || true
                [ -n "$OUCH_BIN" ] && [ -x "$OUCH_BIN" ] && HAS_OUCH=1
              fi
            fi
            if [ "$HAS_OUCH" -eq 1 ]; then
              NEED_FILE_FOR_OUCH=1
            else
              rm -rf "$ARIA_DIR"
              continue
            fi
          fi
        fi

        if [ "$NO_VERIFY" -eq 0 ] && [ "$HAS_SHA256SUM" -eq 1 ]; then
          wait_sums_file
          EXPECTED_SHA="$(lookup_expected_sha256 "$SUMS_FILE" "$BUNDLE_NAME" || true)"
          if [ -z "$EXPECTED_SHA" ]; then
            echo "WARN: missing SHA256SUMS entry for ${BUNDLE_NAME}; falling back to upstream downloads" >&2
            rm -rf "$ARIA_DIR"
            break
          fi
          if ! printf '%s  %s\n' "$EXPECTED_SHA" "$ARIA_ARCHIVE" | sha256sum -c --status - >/dev/null 2>&1; then
            echo "WARN: bundle SHA256 verification failed; falling back to upstream downloads" >&2
            rm -rf "$ARIA_DIR"
            break
          fi
        fi

        STAGING_DIR="$(mktemp -d "${BIN_DIR}/.staging.XXXXXX")"
        EXTRACTED_OK=0
        if [ "$NEED_FILE_FOR_OUCH" -eq 1 ]; then
          extract_tar_zst_via_ouch "$ARIA_ARCHIVE" "$STAGING_DIR" && EXTRACTED_OK=1
        else
          extract_tar_stream "$ext" "$STAGING_DIR" < "$ARIA_ARCHIVE" 2>/dev/null && EXTRACTED_OK=1
        fi
        rm -rf "$ARIA_DIR"
        if [ "$EXTRACTED_OK" -eq 1 ]; then
          finalize_bundle_dir "$STAGING_DIR" 1
          BUNDLE_INSTALLED=1
          break
        fi
        rm -rf "$STAGING_DIR"
        STAGING_DIR=""
        continue
      fi
      rm -rf "$ARIA_DIR"
    fi

    # 1. Parallel HTTP Range path (default 8 chunks, zero tee/mkfifo double copy for zstd/gzip)
    if [ "$RANGE_JOBS" -gt 1 ]; then
      PROBE_OUT="$(probe_range_download "$BUNDLE_URL" || true)"
      if [ -n "$PROBE_OUT" ]; then
        TOTAL_BYTES="${PROBE_OUT%%$'\t'*}"
        EFF_URL="${PROBE_OUT#*$'\t'}"
        PARTS_DIR="${TMP_DIR}/bundle_parts_${ext}"
        PARTS_OUT="$(range_download_parts "$EFF_URL" "$TOTAL_BYTES" "$RANGE_JOBS" "$PARTS_DIR" || true)"
        if [ -n "$PARTS_OUT" ]; then
          PARTS_ARR=()
          while IFS= read -r _pf; do
            [ -n "$_pf" ] && PARTS_ARR+=("$_pf")
          done <<< "$PARTS_OUT"

          # Resolve decoder for .tar.zst AFTER the 420MB download completes (so ouch bootstrap was completely hidden!)
          NEED_FILE_FOR_OUCH=0
          if [ "$ext" = "tar.zst" ] && [ "$HAS_ZSTD" -eq 0 ] && [ "$HAS_PY_ZSTD" -eq 0 ]; then
            if try_bootstrap_release_zstd; then
              stop_ouch_bootstrap
            else
              if [ -n "$OUCH_BOOT_PID" ]; then
                wait "$OUCH_BOOT_PID" 2>/dev/null || true
                OUCH_BOOT_PID=""
                if [ -s "$OUCH_BOOT_FILE" ]; then
                  read -r OUCH_BIN < "$OUCH_BOOT_FILE" || true
                  if [ -n "$OUCH_BIN" ] && [ -x "$OUCH_BIN" ]; then
                    HAS_OUCH=1
                  fi
                fi
              fi
              if [ "$HAS_OUCH" -eq 1 ]; then
                NEED_FILE_FOR_OUCH=1
              else
                rm -rf "$PARTS_DIR"
                continue
              fi
            fi
          fi

          # Check expected SHA256 before spawning extract/hash
          EXPECTED_SHA=""
          if [ "$NO_VERIFY" -eq 0 ] && [ "$HAS_SHA256SUM" -eq 1 ]; then
            wait_sums_file
            EXPECTED_SHA="$(lookup_expected_sha256 "$SUMS_FILE" "$BUNDLE_NAME" || true)"
            if [ -z "$EXPECTED_SHA" ]; then
              echo "WARN: missing SHA256SUMS entry for ${BUNDLE_NAME}; falling back to upstream downloads" >&2
              rm -rf "$PARTS_DIR"
              break
            fi
          fi

          STAGING_DIR="$(mktemp -d "${BIN_DIR}/.staging.XXXXXX")"
          HASH_OUT="${TMP_DIR}/bundle_actual.sha256"
          rm -f "$HASH_OUT"
          EXTRACTED_OK=0

          if [ "$NEED_FILE_FOR_OUCH" -eq 1 ]; then
            # Single-pass merge + SHA256 via tee (eliminates an extra 420MB read before ouch runs)
            OUCH_ARCHIVE="${PARTS_DIR}/bundle.${ext}"
            if [ "$NO_VERIFY" -eq 0 ] && [ "$HAS_SHA256SUM" -eq 1 ]; then
              if [ "$HAS_TEE" -eq 1 ]; then
                cat "${PARTS_ARR[@]}" | tee "$OUCH_ARCHIVE" | sha256sum > "$HASH_OUT" 2>/dev/null || true
              else
                cat "${PARTS_ARR[@]}" > "$OUCH_ARCHIVE" && sha256sum "$OUCH_ARCHIVE" > "$HASH_OUT" 2>/dev/null || true
              fi
              rm -f "${PARTS_ARR[@]}"
              if ! verify_sha256_file_matches "$HASH_OUT" "$EXPECTED_SHA"; then
                echo "WARN: bundle SHA256 verification failed; falling back to upstream downloads" >&2
                rm -rf "$PARTS_DIR" "$STAGING_DIR"
                STAGING_DIR=""
                break
              fi
            else
              cat "${PARTS_ARR[@]}" > "$OUCH_ARCHIVE" || true
              rm -f "${PARTS_ARR[@]}"
            fi
            if [ -s "$OUCH_ARCHIVE" ] && extract_tar_zst_via_ouch "$OUCH_ARCHIVE" "$STAGING_DIR"; then
              EXTRACTED_OK=1
            fi
          elif [ "$NO_VERIFY" -eq 0 ] && [ "$HAS_SHA256SUM" -eq 1 ]; then
            # Overlap SHA256 verification and decompression over page-cached part.* files on separate CPU cores.
            # Safety preserved: STAGING_DIR is discarded and never moved into BIN_DIR unless SHA256 matches.
            cat "${PARTS_ARR[@]}" | sha256sum > "$HASH_OUT" 2>/dev/null &
            HASH_PID=$!
            if cat "${PARTS_ARR[@]}" | extract_tar_stream "$ext" "$STAGING_DIR" 2>/dev/null; then
              EXTRACTED_OK=1
            fi
            wait "$HASH_PID" 2>/dev/null || true
            if ! verify_sha256_file_matches "$HASH_OUT" "$EXPECTED_SHA"; then
              echo "WARN: bundle SHA256 verification failed; falling back to upstream downloads" >&2
              rm -rf "$PARTS_DIR" "$STAGING_DIR"
              STAGING_DIR=""
              break
            fi
          else
            if cat "${PARTS_ARR[@]}" | extract_tar_stream "$ext" "$STAGING_DIR" 2>/dev/null; then
              EXTRACTED_OK=1
            fi
          fi

          rm -rf "$PARTS_DIR"
          if [ "$EXTRACTED_OK" -eq 1 ]; then
            finalize_bundle_dir "$STAGING_DIR" 1
            BUNDLE_INSTALLED=1
            break
          fi
          rm -rf "$STAGING_DIR"
          STAGING_DIR=""
          continue
        fi
      fi
    fi

    # 2. Single-stream fallback (if zstd is missing, check release zstd once; ouch requires file input)
    if [ "$ext" = "tar.zst" ] && [ "$HAS_ZSTD" -eq 0 ] && [ "$HAS_PY_ZSTD" -eq 0 ]; then
      try_bootstrap_release_zstd || continue
    fi

    if [ "$NO_VERIFY" -eq 1 ] || [ "$HAS_SHA256SUM" -eq 0 ]; then
      if fetch "$BUNDLE_URL" 2>/dev/null | extract_tar_stream "$ext" "$BIN_DIR" 2>/dev/null; then
        finalize_bundle_dir "$BIN_DIR" 0
        BUNDLE_INSTALLED=1
        break
      fi
    else
      STAGING_DIR="$(mktemp -d "${BIN_DIR}/.staging.XXXXXX")"
      HASH_OUT="${TMP_DIR}/bundle_actual.sha256"
      if stream_and_extract_verified "$BUNDLE_URL" "$ext" "$STAGING_DIR" "$HASH_OUT"; then
        wait_sums_file
        EXPECTED_SHA="$(lookup_expected_sha256 "$SUMS_FILE" "$BUNDLE_NAME" || true)"
        if [ -z "$EXPECTED_SHA" ]; then
          echo "WARN: missing SHA256SUMS entry for ${BUNDLE_NAME}; falling back to upstream downloads" >&2
          rm -rf "$STAGING_DIR"
          STAGING_DIR=""
          break
        fi
        if ! verify_sha256_file_matches "$HASH_OUT" "$EXPECTED_SHA"; then
          echo "WARN: bundle SHA256 verification failed; falling back to upstream downloads" >&2
          rm -rf "$STAGING_DIR"
          STAGING_DIR=""
          break
        fi
        finalize_bundle_dir "$STAGING_DIR" 1
        BUNDLE_INSTALLED=1
        break
      fi
      rm -rf "$STAGING_DIR"
      STAGING_DIR=""
    fi
  done

  stop_ouch_bootstrap
  wait_sums_file
fi

# Android/Termux Bionic native package bootstrap — batched apt-cache + fully overlapped with GitHub downloads
PKG_PID=""
PKG_CMDS_SET=","
PKG_HAS_PYTHON=0
PKG_UPDATED=0
CUSTOM_STAGE_DIR=""
CUSTOM_STAGE_PID=""
CUSTOM_STAGE_MARKER="${TMP_DIR}/custom_installed"
PIDS=()

ensure_pkg_index() {
  if [ "$PKG_UPDATED" -eq 0 ]; then
    PKG_UPDATED=1
    DEBIAN_FRONTEND=noninteractive pkg update -y >/dev/null 2>&1 || true
  fi
}

# Query apt-cache once for all candidate packages instead of forking per tool
query_apt_available_set() {
  local out=""
  if command -v apt-cache >/dev/null 2>&1; then
    out="$(apt-cache show "$@" 2>/dev/null | awk '/^Package:/ { print $2 }' | sort -u || true)"
  else
    out="$(printf '%s\n' "$@")"
  fi
  printf '%s\n' "$out"
}

is_in_csv_set() {
  local set_csv="$1" item="$2"
  case "$set_csv" in
    *",${item},"*) return 0 ;;
    *) return 1 ;;
  esac
}

if [ "$BUNDLE_INSTALLED" -eq 0 ] && [ "$IS_ANDROID" -eq 1 ] && [ "$HAS_PKG" -eq 1 ] && [ "$NO_PKG" -eq 0 ]; then
  CANDIDATE_PKGS=()
  CANDIDATE_PAIRS=()
  if [ "$HAS_PYTHON" -eq 0 ]; then
    CANDIDATE_PKGS+=("python")
  fi

  TOOL_SPECS=(
    "slim:rtk" "slim:rg" "slim:fd" "slim:tokei" "slim:eza"
    "minimal:uv"
    "core:sd" "core:yq" "core:jq" "core:mdq" "core:htmlq" "core:difft" "core:ast-grep" "core:ruff"
    "android-dev:hyperfine" "android-dev:bat" "android-dev:delta" "android-dev:adb" "android-dev:aapt2" "android-dev:apksigner" "android-dev:apktool" "android-dev:sqlite3"
    "full:dasel" "full:ruplacer" "full:f2" "full:lychee" "full:duckdb"
    "full:mlr" "full:ouch" "full:xh" "full:grpcurl" "full:doggo" "full:miniserve" "full:croc"
    "full:gh" "full:lazygit" "full:gitleaks" "full:git-cliff"
    "full:duf" "full:gdu" "full:btm" "full:procs"
    "full:fzf" "full:zoxide" "full:watchexec" "full:tldr" "full:gum"
    "full:age" "full:sops"
    "full:hexyl" "full:pastel" "full:grex" "full:dotenv-linter"
    "full:shfmt" "full:shellcheck" "full:fend" "full:tspin" "full:oha"
    "full:viddy" "full:gping" "full:qrtool" "full:glow"
    "full:biome" "full:scc" "full:oxipng" "full:git-lfs" "full:dos2unix" "full:lsof"
  )
  for spec in "${TOOL_SPECS[@]}"; do
    tier="${spec%%:*}"
    cmd="${spec##*:}"
    should_install "$cmd" "$tier" || continue
    cmd_already_installed "$cmd" && continue
    pkg_name="$(termux_pkg_for "$cmd")"
    [ -n "$pkg_name" ] || continue
    CANDIDATE_PKGS+=("$pkg_name")
    CANDIDATE_PAIRS+=("${cmd}:${pkg_name}")
  done

  PKG_LIST=()
  if [ "${#CANDIDATE_PKGS[@]}" -gt 0 ]; then
    AVAIL_RAW="$(query_apt_available_set "${CANDIDATE_PKGS[@]}")"
    AVAIL_CSV=","
    while IFS= read -r _p; do
      [ -n "$_p" ] && AVAIL_CSV="${AVAIL_CSV}${_p},"
    done <<< "$AVAIL_RAW"

    # Refresh pkg index once ONLY if any candidate was missing from local cache
    MISSING_ANY=0
    for _cand in "${CANDIDATE_PKGS[@]}"; do
      if ! is_in_csv_set "$AVAIL_CSV" "$_cand"; then
        MISSING_ANY=1
        break
      fi
    done
    if [ "$MISSING_ANY" -eq 1 ] && [ "$PKG_UPDATED" -eq 0 ]; then
      ensure_pkg_index
      AVAIL_RAW="$(query_apt_available_set "${CANDIDATE_PKGS[@]}")"
      AVAIL_CSV=","
      while IFS= read -r _p; do
        [ -n "$_p" ] && AVAIL_CSV="${AVAIL_CSV}${_p},"
      done <<< "$AVAIL_RAW"
    fi

    if [ "$HAS_PYTHON" -eq 0 ] && is_in_csv_set "$AVAIL_CSV" "python"; then
      PKG_LIST+=("python")
      PKG_HAS_PYTHON=1
    fi
    for pair in "${CANDIDATE_PAIRS[@]}"; do
      cmd="${pair%%:*}"
      pkg_name="${pair##*:}"
      if is_in_csv_set "$AVAIL_CSV" "$pkg_name"; then
        PKG_LIST+=("$pkg_name")
        PKG_CMDS_SET="${PKG_CMDS_SET}${cmd},"
      fi
    done
  fi

  if [ "${#PKG_LIST[@]}" -gt 0 ]; then
    echo "INFO: installing Android ARM64 packages via pkg: ${PKG_LIST[*]}" >&2
    (
      if ! DEBIAN_FRONTEND=noninteractive pkg install -y "${PKG_LIST[@]}" >/dev/null 2>&1; then
        echo "WARN: batch pkg install failed; retrying individual packages where possible." >&2
        for p in "${PKG_LIST[@]}"; do
          DEBIAN_FRONTEND=noninteractive pkg install -y "$p" >/dev/null 2>&1 || true
        done
      fi
    ) &
    PKG_PID=$!
  fi
fi

# Start custom helper download/staging in parallel (when not installed locally or via bundle)
if [ "$CUSTOM_INSTALLED" -eq 0 ]; then
  if [ "$HAS_PYTHON" -eq 1 ]; then
    fetch_custom_helpers_into "$BIN_DIR" "$LIB_DIR" "$SKILL_DIR" "$CUSTOM_STAGE_MARKER" &
    CUSTOM_STAGE_PID=$!
  elif [ "$PKG_HAS_PYTHON" -eq 1 ]; then
    # Overlap download/extract with pkg install python; commit into BIN_DIR/LIB_DIR once python is confirmed
    CUSTOM_STAGE_DIR="${TMP_DIR}/custom_stage"
    fetch_custom_helpers_into "${CUSTOM_STAGE_DIR}/bin" "${CUSTOM_STAGE_DIR}/lib" "${CUSTOM_STAGE_DIR}/skill" "$CUSTOM_STAGE_MARKER" &
    CUSTOM_STAGE_PID=$!
  else
    if [ "$IS_ANDROID" -eq 1 ]; then
      echo "WARN: python3 not found; skipping Python helpers (bin/* and ai-kit). Install with: pkg install -y python" >&2
    else
      echo "WARN: python3 not found; skipping custom Python helpers (bin/* and ai-kit)." >&2
    fi
  fi
fi

# Resolve CLI command names to mise specs directly from mise.toml ([tools] + optional `# bin:` hints),
# keeping mise.toml as the single source of truth with zero duplicated Bash case tables.
lookup_mise_specs_from_toml() {
  local cfg="$1" wanted_csv="$2" no_npm="$3"
  awk -v wanted_csv="$wanted_csv" -v no_npm="$no_npm" '
    BEGIN {
      in_tools = 0
      n = split(wanted_csv, reqs, ",")
      for (i = 1; i <= n; i++) if (reqs[i] != "") want[reqs[i]] = 1
    }
    /^[[:space:]]*\[/ {
      in_tools = ($0 ~ /^[[:space:]]*\[tools\][[:space:]]*(#.*)?$/)
      next
    }
    !in_tools { next }
    {
      line = $0
      hint = ""
      if (match(line, /#[[:space:]]*bin:[[:space:]]*[^[:space:]]+/)) {
        h = substr(line, RSTART, RLENGTH)
        sub(/^#[[:space:]]*bin:[[:space:]]*/, "", h)
        hint = h
      }
      sub(/#.*/, "", line)
      if (line !~ /^[[:space:]]*"[^"]+"[[:space:]]*=[[:space:]]*"[^"]+"/) next
      spec = line; sub(/^[[:space:]]*"/, "", spec); sub(/".*$/, "", spec)
      if (no_npm == "1" && spec ~ /^npm:/) next
      ver = line; sub(/^[[:space:]]*"[^"]+"[[:space:]]*=[[:space:]]*"/, "", ver); sub(/".*$/, "", ver)
      full_spec = (ver != "" && ver != "latest") ? (spec "@" ver) : spec

      if (hint != "") {
        m = split(hint, names, ",")
      } else {
        tail = spec
        if (index(tail, "/") > 0) sub(/^.*\//, "", tail)
        else sub(/^[^:]+:/, "", tail)
        names[1] = tail
        m = 1
      }
      for (j = 1; j <= m; j++) {
        nm = names[j]
        if (want[nm] && !seen[full_spec]++) {
          out[nm] = full_spec
        }
      }
    }
    END {
      for (i = 1; i <= n; i++) {
        nm = reqs[i]
        if (nm in out) print out[nm]
      }
    }
  ' "$cfg"
}

# Delegate Linux non-bundle / --only installs to mise (aqua:/github:/npm: via mise.toml)
# when mise is installed on host (or --use-mise is requested), avoiding hand-rolled HTML scraping.
try_mise_install_fallback() {
  [ "$IS_ANDROID" -eq 0 ] || return 1
  [ "$HAS_MISE" -eq 1 ] || return 1
  if [ "$USE_MISE" -eq 0 ] && [ "$USE_BUNDLE" -eq 1 ] && [ "$ONLY_SET" -eq 0 ]; then
    return 1
  fi

  local mise_cfg=""
  if [ -n "$SCRIPT_DIR" ] && [ -f "${SCRIPT_DIR}/mise.toml" ]; then
    mise_cfg="${SCRIPT_DIR}/mise.toml"
  else
    local raw_base="${GITHUB_BASE/github.com/raw.githubusercontent.com}"
    local fetched_cfg="${TMP_DIR}/mise.toml"
    if fetch_optional "${raw_base}/${REPO}/${REF}/mise.toml" -o "$fetched_cfg" 2>/dev/null && [ -s "$fetched_cfg" ]; then
      mise_cfg="$fetched_cfg"
    fi
  fi
  [ -n "$mise_cfg" ] || return 1

  local mise_jobs="$RANGE_JOBS"
  [ "$mise_jobs" -lt 4 ] && mise_jobs=4

  if [ "$ONLY_SET" -eq 1 ] && [ -n "$ONLY_TOOLS" ]; then
    local -a mise_specs=()
    local _spec
    while IFS= read -r _spec; do
      [ -n "$_spec" ] && mise_specs+=("$_spec")
    done < <(lookup_mise_specs_from_toml "$mise_cfg" "$ONLY_TOOLS" "$NO_NPM")
    [ "${#mise_specs[@]}" -gt 0 ] || return 1
    echo "INFO: delegating selective install to mise (aqua/github/npm): ${mise_specs[*]}" >&2
    MISE_CONFIG_FILE="$mise_cfg" mise install --yes --jobs "$mise_jobs" "${mise_specs[@]}" >/dev/null 2>&1 || return 1
  elif [ "$MODE" = "full" ]; then
    if [ "$NO_NPM" -eq 1 ]; then
      local nonpm_cfg="${TMP_DIR}/mise.no-npm.toml"
      grep -vE '^[[:space:]]*"npm:' "$mise_cfg" > "$nonpm_cfg" || cp "$mise_cfg" "$nonpm_cfg"
      mise_cfg="$nonpm_cfg"
    fi
    echo "INFO: delegating full fallback install to mise (${mise_cfg})" >&2
    MISE_CONFIG_FILE="$mise_cfg" mise install --yes --jobs "$mise_jobs" >/dev/null 2>&1 || return 1
  else
    return 1
  fi

  local mise_shims="${MISE_DATA_DIR:-${XDG_DATA_HOME:-${HOME}/.local/share}/mise}/shims"
  if [ -d "$mise_shims" ]; then
    export PATH="${mise_shims}:${PATH}"
  fi
  hash -r
  return 0
}

# Fallback or --only / aarch64 / Android non-pkg mode: install requested binaries in parallel
if [ "$BUNDLE_INSTALLED" -eq 0 ]; then
  try_mise_install_fallback || true
  init_gh_auth
  prefetch_manifest

  # Spawn only tools matching the phase filter:
  #   phase="non-pkg": skip commands currently being installed by pkg (runs overlapped with pkg!)
  #   phase="pkg-only": only commands that were queued for pkg (catches any pkg failure after wait)
  #   phase="all": spawn all requested tools
  spawn_if() {
    local phase="$1" tier="$2"; shift 2
    local cmd="$1"
    should_install "$cmd" "$tier" || return 0
    case "$phase" in
      non-pkg)  is_in_csv_set "$PKG_CMDS_SET" "$cmd" && return 0 ;;
      pkg-only) is_in_csv_set "$PKG_CMDS_SET" "$cmd" || return 0 ;;
      all)      ;;
    esac
    install_bin "$@" &
    PIDS+=($!)
  }

  spawn_jar_if() {
    local phase="$1" tier="$2" cmd="$3" source="$4" pattern="$5"
    should_install "$cmd" "$tier" || return 0
    case "$phase" in
      non-pkg)  is_in_csv_set "$PKG_CMDS_SET" "$cmd" && return 0 ;;
      pkg-only) is_in_csv_set "$PKG_CMDS_SET" "$cmd" || return 0 ;;
      all)      ;;
    esac
    install_jar_tool "$cmd" "$source" "$pattern" &
    PIDS+=($!)
  }

  spawn_jvm_if() {
    local phase="$1" tier="$2" cmd="$3" source="$4" pattern="$5"
    should_install "$cmd" "$tier" || return 0
    case "$phase" in
      non-pkg)  is_in_csv_set "$PKG_CMDS_SET" "$cmd" && return 0 ;;
      pkg-only) is_in_csv_set "$PKG_CMDS_SET" "$cmd" || return 0 ;;
      all)      ;;
    esac
    install_jvm_script_bin "$cmd" "$source" "$pattern" &
    PIDS+=($!)
  }

  spawn_jadx_if() {
    local phase="$1" tier="$2" source="$3" pattern="$4"
    should_install "jadx" "$tier" || return 0
    case "$phase" in
      non-pkg)  is_in_csv_set "$PKG_CMDS_SET" "jadx" && return 0 ;;
      pkg-only) is_in_csv_set "$PKG_CMDS_SET" "jadx" || return 0 ;;
      all)      ;;
    esac
    install_jadx "$source" "$pattern" &
    PIDS+=($!)
  }

  spawn_platform_tools_if() {
    local phase="$1" tier="$2"
    if ! should_install "adb" "$tier" && ! should_install "fastboot" "$tier"; then
      return 0
    fi
    case "$phase" in
      non-pkg)  is_in_csv_set "$PKG_CMDS_SET" "adb" && return 0 ;;
      pkg-only) is_in_csv_set "$PKG_CMDS_SET" "adb" || return 0 ;;
      all)      ;;
    esac
    install_android_platform_tools &
    PIDS+=($!)
  }

  # On Android Bionic, skip upstream gnu-only binaries (dynamic glibc linker is absent).
  skip_unsupported() {
    local phase="$1" tier="$2" cmd="$3" reason="$4"
    should_install "$cmd" "$tier" || return 0
    case "$phase" in
      non-pkg)  is_in_csv_set "$PKG_CMDS_SET" "$cmd" && return 0 ;;
      pkg-only) is_in_csv_set "$PKG_CMDS_SET" "$cmd" || return 0 ;;
      all)      ;;
    esac
    cmd_already_installed "$cmd" && return 0
    echo "INFO: skipping ${cmd} on ${PLATFORM_LABEL} (${reason})." >&2
    record_skip "$cmd"
  }

  dispatch_tools_for_phase() {
    local phase="$1"
    if [ "$ARCH_NORM" = "aarch64" ]; then
      # Slim tier
      spawn_if "$phase" slim    rtk      "rtk-ai/rtk"            'rtk-aarch64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" slim    rg       "BurntSushi/ripgrep"    'ripgrep-.*-aarch64-unknown-linux-musl\.tar\.gz$' "rg" "$([ "$IS_ANDROID" -eq 0 ] && echo 'ripgrep-.*-aarch64-unknown-linux-gnu\.tar\.gz$' || true)"
      spawn_if "$phase" slim    fd       "sharkdp/fd"            'fd-.*-aarch64-unknown-linux-musl\.tar\.gz$'
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" slim  tokei    "XAMPPRocky/tokei"      'tokei-aarch64-unknown-linux-gnu\.tar\.gz$'
        spawn_if "$phase" slim  eza      "eza-community/eza"     'eza_aarch64-unknown-linux-gnu\.tar\.gz$'
      else
        skip_unsupported "$phase" slim tokei "no static/musl aarch64 release; install via pkg install tokei"
        skip_unsupported "$phase" slim eza   "no static/musl aarch64 release; install via pkg install eza"
      fi

      # Minimal tier
      spawn_if "$phase" minimal uv       "astral-sh/uv"          'uv-aarch64-unknown-linux-musl\.tar\.gz$'
      if [ "$MODE" = "minimal" ]; then
        spawn_if "$phase" minimal rtk    "rtk-ai/rtk"            'rtk-aarch64-unknown-linux-musl\.tar\.gz$'
      fi

      # Core tier
      spawn_if "$phase" core    sd       "chmln/sd"              'sd-.*-aarch64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" core    yq       "mikefarah/yq"          'yq_linux_arm64$'                                  "yq"
      spawn_if "$phase" core    jq       "jqlang/jq"             '^jq-linux-arm64$'                                 "jq"
      spawn_if "$phase" core    xq       "sibprogrammer/xq"      'xq_.*_linux_arm64\.tar\.gz$'                      "xq"
      skip_unsupported "$phase" core mdq   "no prebuilt Linux aarch64 release; use cargo install"
      skip_unsupported "$phase" core htmlq "no prebuilt Linux aarch64 release; use cargo install"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" core  difft    "Wilfred/difftastic"    'difft-.*aarch64-unknown-linux-gnu\.tar\.gz$'
      else
        skip_unsupported "$phase" core difft "no static/musl aarch64 release; install via pkg install difftastic"
      fi
      spawn_if "$phase" core    ast-grep "ast-grep/ast-grep"     'app-aarch64-unknown-linux-musl\.zip$'             "ast-grep" "$([ "$IS_ANDROID" -eq 0 ] && echo 'app-aarch64-unknown-linux-gnu\.zip$' || true)"
      spawn_if "$phase" core    ruff     "astral-sh/ruff"        'ruff-aarch64-unknown-linux-musl\.tar\.gz$'

      # Android Dev tier (lightweight Android APK/AAB/Kotlin/XML/build/device CLI tools)
      spawn_if "$phase" android-dev hyperfine "sharkdp/hyperfine" 'hyperfine-.*-aarch64-unknown-linux-musl\.tar\.gz$' "hyperfine"
      spawn_if "$phase" android-dev bat       "sharkdp/bat"       'bat-.*-aarch64-unknown-linux-musl\.tar\.gz$'       "bat"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" android-dev delta   "dandavison/delta"  'delta-.*-aarch64-unknown-linux-gnu\.tar\.gz$'      "delta"
        skip_unsupported "$phase" android-dev adb       "official Google platform-tools only publishes Linux x86_64; install android-tools via distro package manager"
        skip_unsupported "$phase" android-dev aapt2     "install via Android SDK build-tools or Termux pkg install aapt2"
        skip_unsupported "$phase" android-dev apksigner "use uber-apk-signer or Android SDK build-tools"
        skip_unsupported "$phase" android-dev sqlite3   "install via distro sqlite3 package"
      else
        skip_unsupported "$phase" android-dev delta     "no static/musl aarch64 release; install via pkg install git-delta"
        skip_unsupported "$phase" android-dev adb       "install via pkg install android-tools"
        skip_unsupported "$phase" android-dev aapt2     "install via pkg install aapt2"
        skip_unsupported "$phase" android-dev apksigner "install via pkg install apksigner (or use uber-apk-signer)"
        skip_unsupported "$phase" android-dev sqlite3   "install via pkg install sqlite"
      fi
      spawn_jvm_if  "$phase" android-dev ktlint          "pinterest/ktlint"          '^ktlint$'
      spawn_jar_if  "$phase" android-dev bundletool      "google/bundletool"         '^bundletool-all-.*\.jar$'
      spawn_jar_if  "$phase" android-dev apktool         "iBotPeaches/Apktool"       '^apktool_.*\.jar$'
      spawn_jadx_if "$phase" android-dev                 "skylot/jadx"               '^jadx-[0-9].*\.zip$'
      spawn_jar_if  "$phase" android-dev uber-apk-signer "patrickfav/uber-apk-signer" '^uber-apk-signer-.*\.jar$'

      # Full tier (Data/Files, Network/API, Git/Repo, Disk/System, Watch/Workflow, Security/Crypto)
      spawn_if "$phase" full    dasel     "TomWright/dasel"       'dasel_linux_arm64$'                               "dasel"
      skip_unsupported "$phase" full ruplacer "no prebuilt Linux aarch64 release; use cargo install"
      spawn_if "$phase" full    f2        "ayoisaiah/f2"          'f2_.*_linux_arm64\.tar\.gz$'
      spawn_if "$phase" full    lychee    "lycheeverse/lychee"    'lychee-.*aarch64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" full    duckdb    "duckdb/duckdb"         'duckdb[-_]cli-linux-arm64-musl\.tar\.gz$'         "duckdb" "$([ "$IS_ANDROID" -eq 0 ] && echo 'duckdb[-_]cli-linux-arm64\.tar\.gz$' || true)"

      # File & Data processing
      spawn_if "$phase" full    mlr       "johnkerl/miller"       'miller-.*-linux-arm64\.tar\.gz$'                  "mlr"
      spawn_if "$phase" full    ouch      "ouch-org/ouch"         'ouch-aarch64-unknown-linux-musl\.tar\.gz$'        "ouch"
      spawn_if "$phase" full    fx        "antonmedv/fx"          '^fx_linux_arm64$'                                 "fx"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" full  choose    "theryangeary/choose"   '^choose-aarch64-unknown-linux-gnu$'               "choose"
      else
        skip_unsupported "$phase" full choose "no static/musl aarch64 release; use cargo install choose"
      fi

      # Network, API & Transfer
      spawn_if "$phase" full    xh        "ducaale/xh"            'xh-.*-aarch64-unknown-linux-musl\.tar\.gz$'       "xh"
      spawn_if "$phase" full    websocat  "vi/websocat"           '^websocat\.aarch64-unknown-linux-musl$'           "websocat"
      spawn_if "$phase" full    grpcurl   "fullstorydev/grpcurl"  'grpcurl_.*_linux_arm64\.tar\.gz$'                 "grpcurl"
      spawn_if "$phase" full    doggo     "mr-karan/doggo"        'doggo[_-].*[Ll]inux[_-](arm64|aarch64)\.tar\.gz$' "doggo"
      spawn_if "$phase" full    miniserve "svenstaro/miniserve"   '^miniserve-.*-aarch64-unknown-linux-musl$'        "miniserve" "$([ "$IS_ANDROID" -eq 0 ] && echo '^miniserve-.*-aarch64-unknown-linux-gnu$' || true)"
      spawn_if "$phase" full    croc      "schollz/croc"          'croc_.*_Linux-ARM64\.tar\.gz$'                    "croc"

      # Git & Repo Maintenance
      spawn_if "$phase" full    gh        "cli/cli"               'gh_.*_linux_arm64\.tar\.gz$'                      "gh"
      spawn_if "$phase" full    lazygit   "jesseduffield/lazygit" 'lazygit_.*_[Ll]inux_arm64\.tar\.gz$'              "lazygit"
      spawn_if "$phase" full    gitleaks  "gitleaks/gitleaks"     'gitleaks_.*_linux_arm64\.tar\.gz$'                "gitleaks"
      spawn_if "$phase" full    git-cliff "orhun/git-cliff"       'git-cliff-.*-aarch64-unknown-linux-musl\.tar\.gz$' "git-cliff"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" full  kondo     "tbillington/kondo"     'kondo-aarch64-unknown-linux-musl\.tar\.gz$'       "kondo" 'kondo-aarch64-unknown-linux-gnu\.tar\.gz$'
      else
        skip_unsupported "$phase" full kondo "no static/musl aarch64 release; use cargo install kondo"
      fi

      # Disk, System & Process Monitoring
      spawn_if "$phase" full    dua       "Byron/dua-cli"         'dua-.*-aarch64-unknown-linux-musl\.tar\.gz$'      "dua"
      spawn_if "$phase" full    duf       "muesli/duf"            'duf_.*_linux_arm64\.tar\.gz$'                     "duf"
      spawn_if "$phase" full    gdu       "dundee/gdu"            'gdu_linux_arm64\.(tgz|tar\.gz)$'                  "gdu"
      spawn_if "$phase" full    btm       "ClementTsang/bottom"   'bottom[_-].*aarch64-unknown-linux-musl\.tar\.gz$' "btm"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" full  procs     "dalance/procs"         'procs-.*-aarch64-linux\.zip$'                     "procs"
      else
        skip_unsupported "$phase" full procs "no static/musl aarch64 release; install via pkg install procs"
      fi

      # File Watch, Fuzzy Search & Workflow Helpers
      spawn_if "$phase" full    fzf       "junegunn/fzf"          'fzf-.*-linux_arm64\.tar\.gz$'                     "fzf"
      spawn_if "$phase" full    zoxide    "ajeetdsouza/zoxide"    'zoxide-.*-aarch64-unknown-linux-musl\.tar\.gz$'   "zoxide"
      spawn_if "$phase" full    watchexec "watchexec/watchexec"   'watchexec-.*-aarch64-unknown-linux-musl\.tar\.xz$' "watchexec"
      spawn_if "$phase" full    tldr      "tealdeer-rs/tealdeer"  '^tealdeer-linux-aarch64-musl$'                    "tldr"
      spawn_if "$phase" full    gum       "charmbracelet/gum"     'gum_.*_Linux_arm64\.tar\.gz$'                     "gum"

      # Security, Encryption & Certificates
      spawn_if "$phase" full    age       "FiloSottile/age"       'age-.*-linux-arm64\.tar\.gz$'                     "age"
      spawn_if "$phase" full    sops      "getsops/sops"          '^sops-.*\.linux\.arm64$'                          "sops"
      skip_unsupported "$phase" full jwt "no prebuilt Linux aarch64 musl release; use cargo install jwt-cli"
      spawn_if "$phase" full    step      "smallstep/cli"         'step_linux_.*arm64\.tar\.gz$'                     "step"
      spawn_if "$phase" full    mkcert    "FiloSottile/mkcert"    '^mkcert-v.*-linux-arm64$'                         "mkcert"

      # Ultra-lightweight (~0.7-4 MB) zero-dep everyday static CLIs
      spawn_if "$phase" full    hexyl         "sharkdp/hexyl"               'hexyl-.*-aarch64-unknown-linux-musl\.tar\.gz$'         "hexyl" "$([ "$IS_ANDROID" -eq 0 ] && echo 'hexyl-.*-aarch64-unknown-linux-gnu\.tar\.gz$' || true)"
      spawn_if "$phase" full    pastel        "sharkdp/pastel"              'pastel-.*-aarch64-unknown-linux-musl\.tar\.gz$'        "pastel" "$([ "$IS_ANDROID" -eq 0 ] && echo 'pastel-.*-aarch64-unknown-linux-gnu\.tar\.gz$' || true)"
      spawn_if "$phase" full    grex          "pemistahl/grex"              'grex-.*-aarch64-unknown-linux-musl\.tar\.gz$'          "grex"
      spawn_if "$phase" full    tombi         "tombi-toml/tombi"            'tombi-cli-.*-aarch64-unknown-linux-musl\.tar\.gz$'     "tombi"
      spawn_if "$phase" full    dotenv-linter "dotenv-linter/dotenv-linter" 'dotenv-linter-alpine-aarch64\.tar\.gz$'                "dotenv-linter" "$([ "$IS_ANDROID" -eq 0 ] && echo 'dotenv-linter-linux-aarch64\.tar\.gz$' || true)"
      spawn_if "$phase" full    shfmt         "mvdan/sh"                    '^shfmt_v.*_linux_arm64$'                               "shfmt"
      spawn_if "$phase" full    shellcheck    "koalaman/shellcheck"         'shellcheck-v.*\.linux\.aarch64\.tar\.xz$'              "shellcheck"
      spawn_if "$phase" full    fend          "printfn/fend"                'fend-.*-linux-aarch64\.zip$'                           "fend"
      spawn_if "$phase" full    tspin         "bensadeh/tailspin"           'tailspin-aarch64-unknown-linux-musl\.tar\.gz$'         "tspin"
      spawn_if "$phase" full    oha           "hatoo/oha"                   '^oha-linux-arm64$'                                     "oha"
      spawn_if "$phase" full    viddy         "sachaos/viddy"               'viddy-.*-linux-arm64\.tar\.gz$'                        "viddy"
      spawn_if "$phase" full    gping         "orf/gping"                   'gping-Linux-musl-arm64\.tar\.gz$'                      "gping"
      spawn_if "$phase" full    qrtool        "sorairolake/qrtool"          'qrtool-.*-aarch64-unknown-linux-musl\.tar\.gz$'        "qrtool" 'qrtool-.*-aarch64-unknown-linux-musl\.tar\.xz$'
      spawn_if "$phase" full    glow          "charmbracelet/glow"          'glow_.*_Linux_arm64\.tar\.gz$'                         "glow"
      spawn_if "$phase" full    rip           "MilesCranmer/rip2"           'rip2?-.*-aarch64-unknown-linux-musl\.tar\.gz$'         "rip"
      spawn_if "$phase" full    dysk          "Canop/dysk"                  'dysk-.*-aarch64-unknown-linux-musl\.tar\.gz$'          "dysk"
      spawn_if "$phase" full    csview        "wfxr/csview"                 'csview-.*-aarch64-unknown-linux-musl\.tar\.gz$'        "csview"
      spawn_if "$phase" full    erd           "solidiquis/erdtree"          'erd-.*-aarch64-unknown-linux-musl\.tar\.gz$'           "erd"
      spawn_if "$phase" full    sad           "ms-jpq/sad"                  '^aarch64-unknown-linux-musl\.zip$'                     "sad"
      skip_unsupported "$phase" full hck        "no prebuilt Linux aarch64 release; use cargo install hck"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" full  jaq           "01mf02/jaq"                  '^jaq-aarch64-unknown-linux-gnu$'                       "jaq"
      else
        skip_unsupported "$phase" full jaq      "no static/musl aarch64 release; install via cargo install jaq"
      fi
      skip_unsupported "$phase" full git-absorb "no prebuilt Linux aarch64 release; use cargo install git-absorb"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" full  xcp           "tarka/xcp"                   'xcp-.*-aarch64-unknown-linux-gnu\.tar\.gz$'            "xcp"
        spawn_if "$phase" full  jnv           "ynqa/jnv"                    '^jnv-aarch64-unknown-linux-gnu\.tar\.xz$'              "jnv"
      else
        skip_unsupported "$phase" full xcp      "no static/musl aarch64 release; run on Linux or install via cargo"
        skip_unsupported "$phase" full jnv      "no static/musl aarch64 release; run on Linux or install via cargo"
      fi

      # CI, Lint, Security & Asset Quality Gate CLIs
      spawn_if "$phase" full    biome         "biomejs/biome"               '^biome-linux-arm64-musl$'                              "biome" "$([ "$IS_ANDROID" -eq 0 ] && echo '^biome-linux-arm64$' || true)"
      spawn_if "$phase" full    dprint        "dprint/dprint"               '^dprint-aarch64-unknown-linux-musl\.zip$'              "dprint" "$([ "$IS_ANDROID" -eq 1 ] && echo '^dprint-aarch64-linux-android\.zip$' || true)"
      spawn_if "$phase" full    rumdl         "rvben/rumdl"                 'rumdl-.*-aarch64-unknown-linux-musl\.tar\.gz$'         "rumdl"
      spawn_if "$phase" full    hk            "jdx/hk"                      'hk-aarch64-unknown-linux-musl\.tar\.gz$'               "hk"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" full  hurl          "Orange-OpenSource/hurl"      'hurl-.*-aarch64-unknown-linux-gnu\.tar\.gz$'           "hurl"
      else
        skip_unsupported "$phase" full hurl     "no static/musl aarch64 release; run on Linux or install via cargo"
      fi
      spawn_if "$phase" full    actionlint    "rhysd/actionlint"            'actionlint_.*_linux_arm64\.tar\.gz$'                   "actionlint"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" full  zizmor        "zizmorcore/zizmor"           'zizmor-aarch64-unknown-linux-gnu\.tar\.gz$'            "zizmor"
      else
        skip_unsupported "$phase" full zizmor "no static/musl aarch64 release; run on Linux or install via cargo/uv"
      fi
      spawn_if "$phase" full    opengrep      "opengrep/opengrep"           '^opengrep_linux_aarch64$'                              "opengrep"
      spawn_if "$phase" full    betterleaks   "betterleaks/betterleaks"     'betterleaks_.*_linux_arm64\.tar\.gz$'                  "betterleaks"
      spawn_if "$phase" full    trivy         "aquasecurity/trivy"          'trivy_.*_Linux-ARM64\.tar\.gz$'                        "trivy"
      spawn_if "$phase" full    typos         "crate-ci/typos"              'typos-.*-aarch64-unknown-linux-musl\.tar\.gz$'         "typos"
      spawn_if "$phase" full    scc           "boyter/scc"                  'scc_Linux_arm64\.tar\.gz$'                             "scc"
      if [ "$IS_ANDROID" -eq 0 ]; then
        spawn_if "$phase" full  resvg         "linebender/resvg"            '^resvg-linux-aarch64\.tar\.gz$'                        "resvg"
      else
        skip_unsupported "$phase" full resvg  "no static/musl aarch64 release; run on Linux or install via cargo"
      fi
      spawn_if "$phase" full    oxipng        "shssoichiro/oxipng"          'oxipng-.*-aarch64-unknown-linux-musl\.tar\.gz$'        "oxipng"
    else
      # Linux x86_64 upstream fallback (unchanged targets + Android dev additions)
      spawn_if "$phase" slim    rtk      "rtk-ai/rtk"            'rtk-x86_64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" slim    rg       "BurntSushi/ripgrep"    'ripgrep-.*-x86_64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" slim    fd       "sharkdp/fd"            'fd-.*-x86_64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" slim    tokei    "${GITHUB_BASE}/XAMPPRocky/tokei/releases/download/v12.1.2/tokei-x86_64-unknown-linux-musl.tar.gz"
      spawn_if "$phase" slim    eza      "eza-community/eza"     'eza_x86_64-unknown-linux-musl\.tar\.gz$'

      # Minimal tier
      spawn_if "$phase" minimal uv       "astral-sh/uv"          'uv-x86_64-unknown-linux-musl\.tar\.gz$'
      if [ "$MODE" = "minimal" ]; then
        spawn_if "$phase" minimal rtk    "rtk-ai/rtk"            'rtk-x86_64-unknown-linux-musl\.tar\.gz$'
      fi

      # Core tier
      spawn_if "$phase" core    sd       "chmln/sd"              'sd-.*-x86_64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" core    yq       "mikefarah/yq"          'yq_linux_amd64$'                                  "yq"
      spawn_if "$phase" core    jq       "jqlang/jq"             '^jq-linux-amd64$'                                 "jq"
      spawn_if "$phase" core    xq       "sibprogrammer/xq"      'xq_.*_linux_amd64\.tar\.gz$'                      "xq"
      spawn_if "$phase" core    mdq      "yshavit/mdq"           'mdq-linux-x64-musl\.tar\.gz$'
      spawn_if "$phase" core    htmlq    "mgdm/htmlq"            'htmlq-x86_64-linux\.tar\.gz$'
      spawn_if "$phase" core    difft    "Wilfred/difftastic"    'difft-.*x86_64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" core    ast-grep "ast-grep/ast-grep"     'app-x86_64-unknown-linux-gnu\.zip$'               "ast-grep"
      spawn_if "$phase" core    ruff     "astral-sh/ruff"        'ruff-x86_64-unknown-linux-musl\.tar\.gz$'

      # Android Dev tier (lightweight Android APK/AAB/Kotlin/XML/build/device CLI tools)
      spawn_if "$phase" android-dev hyperfine "sharkdp/hyperfine" 'hyperfine-.*-x86_64-unknown-linux-musl\.tar\.gz$' "hyperfine"
      spawn_if "$phase" android-dev bat       "sharkdp/bat"       'bat-.*-x86_64-unknown-linux-musl\.tar\.gz$'       "bat"
      spawn_if "$phase" android-dev delta     "dandavison/delta"  'delta-.*-x86_64-unknown-linux-musl\.tar\.gz$'     "delta"
      spawn_platform_tools_if "$phase" android-dev
      spawn_jvm_if  "$phase" android-dev ktlint          "pinterest/ktlint"          '^ktlint$'
      spawn_jar_if  "$phase" android-dev bundletool      "google/bundletool"         '^bundletool-all-.*\.jar$'
      spawn_jar_if  "$phase" android-dev apktool         "iBotPeaches/Apktool"       '^apktool_.*\.jar$'
      spawn_jadx_if "$phase" android-dev                 "skylot/jadx"               '^jadx-[0-9].*\.zip$'
      spawn_jar_if  "$phase" android-dev uber-apk-signer "patrickfav/uber-apk-signer" '^uber-apk-signer-.*\.jar$'
      skip_unsupported "$phase" android-dev aapt2     "use Android SDK build-tools or Android Termux pkg install aapt2"
      skip_unsupported "$phase" android-dev apksigner "use uber-apk-signer (included) or Android SDK build-tools"
      skip_unsupported "$phase" android-dev sqlite3   "use system sqlite3 or included sql-peek"

      # Full tier (Data/Files, Network/API, Git/Repo, Disk/System, Watch/Workflow, Security/Crypto)
      spawn_if "$phase" full    dasel     "TomWright/dasel"       'dasel_linux_amd64$'                               "dasel"
      spawn_if "$phase" full    ruplacer  "your-tools/ruplacer"   'ruplacer-.*x86_64-unknown-linux-gnu\.tar\.xz$'
      spawn_if "$phase" full    f2        "ayoisaiah/f2"          'f2_.*_linux_amd64\.tar\.gz$'
      spawn_if "$phase" full    lychee    "lycheeverse/lychee"    'lychee-.*x86_64-unknown-linux-musl\.tar\.gz$'
      spawn_if "$phase" full    duckdb    "duckdb/duckdb"         'duckdb[-_]cli-linux-amd64\.tar\.gz$'              "duckdb"

      # File & Data processing
      spawn_if "$phase" full    mlr       "johnkerl/miller"       'miller-.*-linux-amd64\.tar\.gz$'                  "mlr"
      spawn_if "$phase" full    ouch      "ouch-org/ouch"         'ouch-x86_64-unknown-linux-musl\.tar\.gz$'         "ouch"
      spawn_if "$phase" full    fx        "antonmedv/fx"          '^fx_linux_amd64$'                                 "fx"
      spawn_if "$phase" full    choose    "theryangeary/choose"   '^choose-x86_64-unknown-linux-musl$'               "choose" '^choose-x86_64-unknown-linux-gnu$'

      # Network, API & Transfer
      spawn_if "$phase" full    xh        "ducaale/xh"            'xh-.*-x86_64-unknown-linux-musl\.tar\.gz$'        "xh"
      spawn_if "$phase" full    websocat  "vi/websocat"           '^websocat\.x86_64-unknown-linux-musl$'            "websocat"
      spawn_if "$phase" full    grpcurl   "fullstorydev/grpcurl"  'grpcurl_.*_linux_x86_64\.tar\.gz$'                "grpcurl"
      spawn_if "$phase" full    doggo     "mr-karan/doggo"        'doggo[_-].*[Ll]inux[_-](x86_64|amd64)\.tar\.gz$' "doggo"
      spawn_if "$phase" full    miniserve "svenstaro/miniserve"   '^miniserve-.*-x86_64-unknown-linux-musl$'         "miniserve" '^miniserve-.*-x86_64-unknown-linux-gnu$'
      spawn_if "$phase" full    croc      "schollz/croc"          'croc_.*_Linux-64bit\.tar\.gz$'                    "croc"

      # Git & Repo Maintenance
      spawn_if "$phase" full    gh        "cli/cli"               'gh_.*_linux_amd64\.tar\.gz$'                      "gh"
      spawn_if "$phase" full    lazygit   "jesseduffield/lazygit" 'lazygit_.*_[Ll]inux_x86_64\.tar\.gz$'             "lazygit"
      spawn_if "$phase" full    gitleaks  "gitleaks/gitleaks"     'gitleaks_.*_linux_x64\.tar\.gz$'                  "gitleaks"
      spawn_if "$phase" full    git-cliff "orhun/git-cliff"       'git-cliff-.*-x86_64-unknown-linux-musl\.tar\.gz$' "git-cliff"
      spawn_if "$phase" full    kondo     "tbillington/kondo"     'kondo-x86_64-unknown-linux-musl\.tar\.gz$'        "kondo" 'kondo-x86_64-unknown-linux-gnu\.tar\.gz$'

      # Disk, System & Process Monitoring
      spawn_if "$phase" full    dua       "Byron/dua-cli"         'dua-.*-x86_64-unknown-linux-musl\.tar\.gz$'       "dua"
      spawn_if "$phase" full    duf       "muesli/duf"            'duf_.*_linux_x86_64\.tar\.gz$'                    "duf" 'duf_.*_linux_amd64\.tar\.gz$'
      spawn_if "$phase" full    gdu       "dundee/gdu"            'gdu_linux_amd64\.(tgz|tar\.gz)$'                  "gdu"
      spawn_if "$phase" full    btm       "ClementTsang/bottom"   'bottom[_-].*x86_64-unknown-linux-musl\.tar\.gz$'  "btm"
      spawn_if "$phase" full    procs     "dalance/procs"         'procs-.*-x86_64-linux\.zip$'                      "procs"

      # File Watch, Fuzzy Search & Workflow Helpers
      spawn_if "$phase" full    fzf       "junegunn/fzf"          'fzf-.*-linux_amd64\.tar\.gz$'                     "fzf"
      spawn_if "$phase" full    zoxide    "ajeetdsouza/zoxide"    'zoxide-.*-x86_64-unknown-linux-musl\.tar\.gz$'    "zoxide"
      spawn_if "$phase" full    watchexec "watchexec/watchexec"   'watchexec-.*-x86_64-unknown-linux-musl\.tar\.xz$' "watchexec"
      spawn_if "$phase" full    tldr      "tealdeer-rs/tealdeer"  '^tealdeer-linux-x86_64-musl$'                     "tldr"
      spawn_if "$phase" full    gum       "charmbracelet/gum"     'gum_.*_Linux_x86_64\.tar\.gz$'                    "gum"

      # Security, Encryption & Certificates
      spawn_if "$phase" full    age       "FiloSottile/age"       'age-.*-linux-amd64\.tar\.gz$'                     "age"
      spawn_if "$phase" full    sops      "getsops/sops"          '^sops-.*\.linux\.amd64$'                          "sops"
      spawn_if "$phase" full    jwt       "mike-engel/jwt-cli"    'jwt-linux-musl\.tar\.gz$'                         "jwt" 'jwt-linux\.tar\.gz$'
      spawn_if "$phase" full    step      "smallstep/cli"         'step_linux_.*amd64\.tar\.gz$'                     "step"
      spawn_if "$phase" full    mkcert    "FiloSottile/mkcert"    '^mkcert-v.*-linux-amd64$'                         "mkcert"

      # Ultra-lightweight (~0.7-4 MB) zero-dep everyday static CLIs
      spawn_if "$phase" full    hexyl         "sharkdp/hexyl"               'hexyl-.*-x86_64-unknown-linux-musl\.tar\.gz$'          "hexyl"
      spawn_if "$phase" full    pastel        "sharkdp/pastel"              'pastel-.*-x86_64-unknown-linux-musl\.tar\.gz$'         "pastel"
      spawn_if "$phase" full    grex          "pemistahl/grex"              'grex-.*-x86_64-unknown-linux-musl\.tar\.gz$'           "grex"
      spawn_if "$phase" full    tombi         "tombi-toml/tombi"            'tombi-cli-.*-x86_64-unknown-linux-musl\.tar\.gz$'      "tombi"
      spawn_if "$phase" full    dotenv-linter "dotenv-linter/dotenv-linter" 'dotenv-linter-alpine-x86_64\.tar\.gz$'                 "dotenv-linter" 'dotenv-linter-linux-x86_64\.tar\.gz$'
      spawn_if "$phase" full    shfmt         "mvdan/sh"                    '^shfmt_v.*_linux_amd64$'                               "shfmt"
      spawn_if "$phase" full    shellcheck    "koalaman/shellcheck"         'shellcheck-v.*\.linux\.x86_64\.tar\.xz$'               "shellcheck"
      spawn_if "$phase" full    fend          "printfn/fend"                'fend-.*-linux-x86_64-musl\.zip$'                       "fend" 'fend-.*-linux-x86_64\.zip$'
      spawn_if "$phase" full    tspin         "bensadeh/tailspin"           'tailspin-x86_64-unknown-linux-musl\.tar\.gz$'          "tspin"
      spawn_if "$phase" full    oha           "hatoo/oha"                   '^oha-linux-amd64$'                                     "oha"
      spawn_if "$phase" full    viddy         "sachaos/viddy"               'viddy-.*-linux-x86_64\.tar\.gz$'                       "viddy" 'viddy-.*-linux-amd64\.tar\.gz$'
      spawn_if "$phase" full    gping         "orf/gping"                   'gping-Linux-musl-x86_64\.tar\.gz$'                     "gping"
      spawn_if "$phase" full    qrtool        "sorairolake/qrtool"          'qrtool-.*-x86_64-unknown-linux-musl\.tar\.gz$'         "qrtool" 'qrtool-.*-x86_64-unknown-linux-musl\.tar\.xz$'
      spawn_if "$phase" full    glow          "charmbracelet/glow"          'glow_.*_Linux_x86_64\.tar\.gz$'                        "glow"
      spawn_if "$phase" full    rip           "MilesCranmer/rip2"           'rip2?-.*-x86_64-unknown-linux-musl\.tar\.gz$'          "rip"
      spawn_if "$phase" full    dysk          "Canop/dysk"                  'dysk-.*-x86_64-unknown-linux-musl\.tar\.gz$'           "dysk"
      spawn_if "$phase" full    csview        "wfxr/csview"                 'csview-.*-x86_64-unknown-linux-musl\.tar\.gz$'         "csview"
      spawn_if "$phase" full    erd           "solidiquis/erdtree"          'erd-.*-x86_64-unknown-linux-musl\.tar\.gz$'            "erd"
      spawn_if "$phase" full    sad           "ms-jpq/sad"                  '^x86_64-unknown-linux-musl\.zip$'                      "sad"
      spawn_if "$phase" full    hck           "sstadick/hck"                '^hck-linux-amd64$'                                     "hck"
      spawn_if "$phase" full    jaq           "01mf02/jaq"                  '^jaq-x86_64-unknown-linux-musl$'                       "jaq"
      spawn_if "$phase" full    git-absorb    "tummychow/git-absorb"        'git-absorb-.*-x86_64-unknown-linux-musl\.tar\.gz$'     "git-absorb"
      spawn_if "$phase" full    xcp           "tarka/xcp"                   'xcp-.*-x86_64-unknown-linux-gnu\.tar\.gz$'             "xcp"
      spawn_if "$phase" full    jnv           "ynqa/jnv"                    '^jnv-x86_64-unknown-linux-musl\.tar\.xz$'              "jnv"

      # CI, Lint, Security & Asset Quality Gate CLIs
      spawn_if "$phase" full    biome         "biomejs/biome"               '^biome-linux-x64-musl$'                                "biome" '^biome-linux-x64$'
      spawn_if "$phase" full    dprint        "dprint/dprint"               '^dprint-x86_64-unknown-linux-musl\.zip$'               "dprint"
      spawn_if "$phase" full    rumdl         "rvben/rumdl"                 'rumdl-.*-x86_64-unknown-linux-musl\.tar\.gz$'          "rumdl"
      spawn_if "$phase" full    hk            "jdx/hk"                      'hk-x86_64-unknown-linux-musl\.tar\.gz$'                "hk"
      spawn_if "$phase" full    hurl          "Orange-OpenSource/hurl"      'hurl-.*-x86_64-unknown-linux-gnu\.tar\.gz$'            "hurl"
      spawn_if "$phase" full    actionlint    "rhysd/actionlint"            'actionlint_.*_linux_amd64\.tar\.gz$'                   "actionlint"
      spawn_if "$phase" full    zizmor        "zizmorcore/zizmor"           'zizmor-x86_64-unknown-linux-gnu\.tar\.gz$'             "zizmor"
      spawn_if "$phase" full    opengrep      "opengrep/opengrep"           '^opengrep_linux_x86$'                                  "opengrep"
      spawn_if "$phase" full    betterleaks   "betterleaks/betterleaks"     'betterleaks_.*_linux_x64\.tar\.gz$'                    "betterleaks"
      spawn_if "$phase" full    trivy         "aquasecurity/trivy"          'trivy_.*_Linux-64bit\.tar\.gz$'                        "trivy"
      spawn_if "$phase" full    typos         "crate-ci/typos"              'typos-.*-x86_64-unknown-linux-musl\.tar\.gz$'          "typos"
      spawn_if "$phase" full    scc           "boyter/scc"                  'scc_Linux_x86_64\.tar\.gz$'                            "scc"
      spawn_if "$phase" full    resvg         "linebender/resvg"            '^resvg-linux-x86_64\.tar\.gz$'                         "resvg"
      spawn_if "$phase" full    oxipng        "shssoichiro/oxipng"          'oxipng-.*-x86_64-unknown-linux-musl\.tar\.gz$'         "oxipng"
    fi
  }

  if [ -n "$PKG_PID" ]; then
    # Start all non-pkg GitHub downloads immediately while pkg install is running
    dispatch_tools_for_phase "non-pkg"
    wait "$PKG_PID" || true
    PKG_PID=""
    hash -r
    check_python
    # Fallback for any package that failed during pkg install
    dispatch_tools_for_phase "pkg-only"
  else
    dispatch_tools_for_phase "all"
  fi
fi

# Wait for any background pkg job (defensive), custom helper download, and binary downloads
if [ -n "$PKG_PID" ]; then
  wait "$PKG_PID" || true
  hash -r
  check_python
fi

if [ -n "$CUSTOM_STAGE_PID" ]; then
  wait "$CUSTOM_STAGE_PID" || true
  if [ -f "$CUSTOM_STAGE_MARKER" ]; then
    if [ -n "$CUSTOM_STAGE_DIR" ]; then
      if [ "$HAS_PYTHON" -eq 1 ]; then
        commit_staged_custom "$CUSTOM_STAGE_DIR"
        CUSTOM_INSTALLED=1
      else
        echo "WARN: python3 not found; skipping Python helpers (bin/* and ai-kit). Install with: pkg install -y python" >&2
      fi
    else
      CUSTOM_INSTALLED=1
    fi
  fi
fi

for pid in "${PIDS[@]}"; do
  wait "$pid" || true
done

wait_or_run_npm_cli_tools

# NOTE: sg alias intentionally removed (ast-grep warns that sg is deprecated)

# On Android, symlink installed commands into writable $PREFIX/bin (already on default non-login PATH)
link_into_prefix_bin

# Record installed mode, skipped tools, and merged tag cache
if [ "$ONLY_SET" -eq 0 ] && [ "$CUSTOM_INSTALLED" -eq 1 ]; then
  printf '%s\n' "$MODE" > "${BIN_DIR}/.installed-mode"
  if [ -s "${TMP_DIR}/skipped_tools" ]; then
    sort -u "${TMP_DIR}/skipped_tools" > "${BIN_DIR}/.installed-skipped"
  else
    rm -f "${BIN_DIR}/.installed-skipped"
  fi
fi

merge_installed_tags

ADDED_LIST=()
UPDATED_LIST=()
UPTODATE_COUNT=0
for _f in "${STATUS_DIR}/added"/*; do [ -f "$_f" ] && ADDED_LIST+=("$(basename "$_f")"); done
for _f in "${STATUS_DIR}/updated"/*; do [ -f "$_f" ] && UPDATED_LIST+=("$(basename "$_f")"); done
for _f in "${STATUS_DIR}/uptodate"/*; do [ -f "$_f" ] && UPTODATE_COUNT=$((UPTODATE_COUNT + 1)); done

ELAPSED=$((SECONDS - START_SEC))
LABEL="$MODE"
[ "$ONLY_SET" -eq 1 ] && LABEL="only:${ONLY_TOOLS:-none}"
if [ "$SYNC_UPDATE" -eq 1 ]; then
  echo "antigravity-cloud-tools (${LABEL}, ${PLATFORM_LABEL}) synced in ${ELAPSED}s (+${#ADDED_LIST[@]} added, ^${#UPDATED_LIST[@]} updated, ${UPTODATE_COUNT} up-to-date)"
  [ "${#ADDED_LIST[@]}" -gt 0 ] && echo "  ADDED=${ADDED_LIST[*]}"
  [ "${#UPDATED_LIST[@]}" -gt 0 ] && echo "  UPDATED=${UPDATED_LIST[*]}"
else
  echo "antigravity-cloud-tools (${LABEL}, ${PLATFORM_LABEL}) installed in ${ELAPSED}s"
fi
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
setup_github_auth
