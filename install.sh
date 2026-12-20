#!/usr/bin/env bash
set -euo pipefail

# Antigravity Cloud & Google AI Studio fast installer (Linux x86_64)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
#   bash install.sh [--minimal | --slim | --ai-studio | --core | --full] [--fast | --no-verify | --verify] [--no-bundle] [--force] [--with-skill] [--no-rc] [--ref <branch|tag>]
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
#   NO_RC            Set to 1 to skip editing ~/.bashrc and ~/.profile

REPO="kohama13135/antigravity-cloud-tools"
REF="${REF:-main}"
BUNDLE_TAG="${BUNDLE_TAG:-bundles-latest}"
SKILL_DIR="${SKILL_DIR:-${HOME}/.agents/skills/cloud-token-tools}"
NO_RC="${NO_RC:-0}"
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
      echo "Usage: install.sh [--minimal | --slim | --ai-studio | --core | --full] [--fast | --no-verify | --verify] [--no-bundle] [--force] [--with-skill] [--no-rc] [--ref <branch|tag>] [--only tool1,tool2] [--check]"
      exit 0
      ;;
    *)
      echo "WARN: ignoring unknown option: $1" >&2
      ;;
  esac
  shift
done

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

mode_rank() {
  case "$1" in
    minimal) echo 1 ;;
    slim)    echo 2 ;;
    core)    echo 3 ;;
    full)    echo 4 ;;
    *)       echo 0 ;;
  esac
}

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo "BIN_DIR=${BIN_DIR}"
  echo "LIB_DIR=${LIB_DIR}"
  if is_on_path "$BIN_DIR"; then
    echo "PATH_STATUS=ok"
  else
    echo "PATH_STATUS=missing (run: export PATH=\"${BIN_DIR}:\$PATH\")"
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

ARCH="$(uname -m)"
if [ "$ARCH" != "x86_64" ] && [ "$USE_BUNDLE" -eq 1 ]; then
  echo "WARN: prebuilt bundles require x86_64 (detected ${ARCH}); disabling bundle download." >&2
  USE_BUNDLE=0
fi

HAS_PYTHON=0
if command -v python3 >/dev/null 2>&1; then
  HAS_PYTHON=1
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
    echo "antigravity-cloud-tools (${EXISTING_MODE}) already installed at ${BIN_DIR} (use --force to reinstall)"
    if ! is_on_path "$BIN_DIR"; then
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

# Only update shell startup files when installing into $HOME/.local/bin and not yet on PATH
if [ "$NO_RC" -eq 0 ] && [ "$BIN_DIR" = "${HOME}/.local/bin" ]; then
  for rc in "${HOME}/.bashrc" "${HOME}/.profile"; do
    if [ -f "$rc" ] && [ -w "$rc" ] && ! grep -q 'HOME/.local/bin' "$rc"; then
      # shellcheck disable=SC2016
      echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$rc"
    fi
  done
fi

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

install_custom_from_repo() {
  local src="$1"
  for f in "${src}/bin/"*; do
    [ -f "$f" ] || continue
    local name
    name="$(basename "$f")"
    cp "$f" "${BIN_DIR}/${name}"
    chmod +x "${BIN_DIR}/${name}"
  done

  rm -rf "${LIB_DIR}/ai_kit"
  cp -R "${src}/packages/ai-kit/src/ai_kit" "${LIB_DIR}/ai_kit"
  write_ai_kit_wrappers

  if [ "$WITH_SKILL" -eq 1 ] && [ -f "${src}/skills/cloud-token-tools/SKILL.md" ]; then
    mkdir -p "$SKILL_DIR"
    cp "${src}/skills/cloud-token-tools/SKILL.md" "${SKILL_DIR}/SKILL.md"
    echo "Skill installed to ${SKILL_DIR}/SKILL.md"
  fi
}

CUSTOM_INSTALLED=0
if [ -n "$SCRIPT_DIR" ]; then
  install_custom_from_repo "$SCRIPT_DIR"
  CUSTOM_INSTALLED=1
fi

parse_asset_url_json() {
  local pattern="$1"
  python3 -c "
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

gh_latest_url() {
  local repo="$1" pattern="$2" json=""
  [ "$HAS_PYTHON" -eq 1 ] || return 1

  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    json="$(gh api "repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -z "$json" ] && [ -n "${GITHUB_TOKEN:-}" ]; then
    json="$(fetch -H "Authorization: Bearer ${GITHUB_TOKEN}" "https://api.github.com/repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -n "$json" ]; then
    printf '%s' "$json" | parse_asset_url_json "$pattern" && return 0
  fi

  # Zero-API-quota fallback via releases/latest redirect + expanded_assets HTML
  local latest_url tag html
  latest_url="$(fetch -o /dev/null -w '%{url_effective}' "https://github.com/${repo}/releases/latest" 2>/dev/null || true)"
  tag="${latest_url##*/}"
  if [ -n "$tag" ] && [ "$tag" != "latest" ]; then
    html="$(fetch "https://github.com/${repo}/releases/expanded_assets/${tag}" 2>/dev/null || true)"
    if [ -n "$html" ]; then
      printf '%s' "$html" | python3 -c "
import re, sys
html = sys.stdin.read()
pat = re.compile(sys.argv[1])
for href in re.findall(r'href=\"(/[^\"]+/releases/download/[^\"]+)\"', html):
    name = href.rsplit('/', 1)[-1]
    if pat.search(name):
        print('https://github.com' + href)
        sys.exit(0)
sys.exit(1)
" "$pattern" && return 0
    fi
  fi

  # Final fallback: unauthenticated REST API
  json="$(fetch "https://api.github.com/repos/${repo}/releases/latest" 2>/dev/null || true)"
  [ -n "$json" ] || return 1
  printf '%s' "$json" | parse_asset_url_json "$pattern"
}

install_bin() {
  local cmd="$1" source="$2" pattern="${3:-}" bin_name="${4:-$1}"
  if [ "$FORCE" -eq 0 ]; then
    if [ -x "${BIN_DIR}/${cmd}" ] || command -v "$cmd" >/dev/null 2>&1; then
      return 0
    fi
  fi

  local url work
  case "$source" in
    https://*|http://*) url="$source" ;;
    *)
      url="$(gh_latest_url "$source" "$pattern")" || {
        echo "WARN: failed to resolve ${cmd} (${source})" >&2
        return 0
      }
      ;;
  esac

  work="${TMP_DIR}/dl_${cmd}"
  mkdir -p "$work"
  case "$url" in
    *.tar.gz|*.tgz)
      fetch "$url" | tar -xz -C "$work"
      ;;
    *.tar.xz)
      fetch "$url" | tar -xJ -C "$work"
      ;;
    *.zip)
      fetch "$url" -o "${work}/pkg.zip"
      if command -v unzip >/dev/null 2>&1; then
        unzip -q -o "${work}/pkg.zip" -d "$work"
      elif [ "$HAS_PYTHON" -eq 1 ]; then
        python3 -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "${work}/pkg.zip" "$work"
      else
        echo "WARN: neither unzip nor python3 available to extract ${cmd}" >&2
        return 0
      fi
      ;;
    *)
      fetch "$url" -o "${work}/${bin_name}"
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

# Fast path: single-request all-in-one prebuilt bundle from GitHub Releases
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
    install_custom_from_repo "${TMP_DIR}/repo"
  else
    echo "WARN: python3 not found; skipping custom Python helpers (bin/* and ai-kit)." >&2
  fi
fi

# Fallback or --only mode: install requested binaries in parallel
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

  # Slim tier (also used by --ai-studio / --web)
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

  for pid in "${PIDS[@]}"; do
    wait "$pid" || true
  done
fi

# Convenience alias: sg -> ast-grep if available
if [ -x "${BIN_DIR}/ast-grep" ]; then
  ln -sf "ast-grep" "${BIN_DIR}/sg"
fi

# Record installed mode for idempotent fast-skip (only when not using --only)
if [ "$ONLY_SET" -eq 0 ]; then
  printf '%s\n' "$MODE" > "${BIN_DIR}/.installed-mode"
fi

ELAPSED=$((SECONDS - START_SEC))
LABEL="$MODE"
[ "$ONLY_SET" -eq 1 ] && LABEL="only:${ONLY_TOOLS:-none}"
echo "antigravity-cloud-tools (${LABEL}) installed in ${ELAPSED}s"
echo "  BIN_DIR=${BIN_DIR}"
echo "  LIB_DIR=${LIB_DIR}"
if ! is_on_path "$BIN_DIR"; then
  echo "  PATH_HINT=export PATH=\"${BIN_DIR}:\$PATH\""
fi
find "$BIN_DIR" -maxdepth 1 -mindepth 1 ! -name '.*' -printf '%f\n' | sort | tr '\n' ' '; echo
