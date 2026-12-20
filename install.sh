#!/usr/bin/env bash
set -euo pipefail

# Universal fast installer for Cloud Antigravity, Gemini Task, and Google AI Studio Build (Linux x86_64)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.sh | bash -s -- --core
#   bash install.sh [--minimal | --slim | --core | --full] [--fast | --no-verify] [--no-bundle] [--force] [--with-skill] [--with-agy-fast] [--with-android] [--ref <branch|tag>]
#   bash install.sh --only rg,fd,duckdb
#   bash install.sh --check
# Optional env vars:
#   BIN_DIR          Target bin directory (default: $HOME/.local/bin)
#   SKILL_DIR        Target skill directory for --with-skill (default: $HOME/.agents/skills/cloud-token-tools)
#   AGY_FAST_DIR     Target plugin directory for --with-agy-fast (default: $HOME/.gemini/config/plugins/agy-fast)
#   REF              Git branch or tag to fetch when piped (default: main)
#   CURL_USER_AGENT  Custom User-Agent header for all HTTP requests
#   GITHUB_TOKEN     Optional token to avoid GitHub API rate limits

REPO="kohama13135/antigravity-cloud-tools"
REF="${REF:-main}"
BUNDLE_TAG="bundles-latest"
BIN_DIR="${BIN_DIR:-${HOME}/.local/bin}"
LIB_DIR="${HOME}/.local/lib/ai-kit"
SKILL_DIR="${SKILL_DIR:-${HOME}/.agents/skills/cloud-token-tools}"
AGY_FAST_DIR="${AGY_FAST_DIR:-${HOME}/.gemini/config/plugins/agy-fast}"
MODE="core"
USE_BUNDLE=1
NO_VERIFY=0
FORCE=0
CHECK_ONLY=0
WITH_SKILL=0
WITH_AGY_FAST=0
WITH_ANDROID=0
VERBOSE=0
ONLY_TOOLS=""
ONLY_SET=0

while [ $# -gt 0 ]; do
  case "$1" in
    --minimal)       MODE="minimal" ;;
    --slim)          MODE="slim" ;;
    --core)          MODE="core" ;;
    --full)          MODE="full" ;;
    --fast|--no-verify) NO_VERIFY=1 ;;
    --no-bundle)     USE_BUNDLE=0 ;;
    --force)         FORCE=1 ;;
    --check)         CHECK_ONLY=1 ;;
    --with-skill)    WITH_SKILL=1 ;;
    --with-agy-fast) WITH_AGY_FAST=1 ;;
    --with-android)  WITH_ANDROID=1 ;;
    -v|--verbose)    VERBOSE=1 ;;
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
      echo "Usage: install.sh [--minimal | --slim | --core | --full] [--fast | --no-verify] [--no-bundle] [--force] [--with-skill] [--with-agy-fast] [--with-android] [--ref <branch|tag>] [--only tool1,tool2] [--check]"
      exit 0
      ;;
  esac
  shift
done

if [ "$MODE" = "full" ] && [ "$ONLY_SET" -eq 0 ]; then
  WITH_SKILL=1
  if [ "${SKIP_HOST_EXTRAS:-0}" -eq 0 ]; then
    WITH_AGY_FAST=1
    WITH_ANDROID=1
  fi
fi

ANDROID_LIB_DIR="${ANDROID_LIB_DIR:-${HOME}/.local/lib/android-tools}"

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo "BIN_DIR=${BIN_DIR}"
  case ":${PATH}:" in
    *":${BIN_DIR}:"*) echo "PATH_STATUS=ok" ;;
    *)                echo "PATH_STATUS=missing (run: export PATH=\"${BIN_DIR}:\$PATH\")" ;;
  esac
  export PATH="${BIN_DIR}:${HOME}/.android/cli/bin:${PATH}"
  for c in peek-data diff-struct fold-log code-outline dep-peek docx-peek env-diff gh-assets git-brief img-peek md-toc mv-ref openapi-peek pdf-toc pptx-peek repo-pulse run-compact sql-peek text-probe time-conv url-codec web-peek web-search xlsx-peek zip-peek uv rtk rg fd sd jq yq gh shellcheck tokei scc eza mdq htmlq difft ast-grep sg ruff dasel ruplacer f2 lychee duckdb just mlr biome ty xh hurl oxipng resvg gron rga actionlint taplo shfmt qsv hadolint gitleaks osv-scanner hl hyperfine code2prompt delta yek snip xerj ouch dust duf procs choose bat csview zizmor dotenv-linter doggo watchexec pastel oha typos websocat jc agrind fend dprint rust-parallel step ktlint ktfmt cwebp dwebp detekt bundletool diffuse jadx maestro svgo svg2vectordrawable android; do
    if loc="$(command -v "$c" 2>/dev/null)"; then
      printf "OK\t%-18s\t%s\n" "$c" "$loc"
    else
      printf "MISS\t%-18s\t-\n" "$c"
    fi
  done
  if [ -f "${AGY_FAST_DIR}/plugin.json" ]; then
    printf "OK\t%-18s\t%s\n" "agy-fast" "$AGY_FAST_DIR"
  else
    printf "MISS\t%-18s\t-\n" "agy-fast"
  fi
  exit 0
fi

fetch() {
  local args=(-fsSL --retry 2 --retry-delay 1)
  if [ -n "${CURL_USER_AGENT:-}" ]; then
    args+=(-A "$CURL_USER_AGENT")
  fi
  curl "${args[@]}" "$@"
}

mkdir -p "$BIN_DIR" "$LIB_DIR"
export PATH="${BIN_DIR}:${PATH}"

# Fast idempotent skip if requested mode is already installed (unless --force or --only)
mode_rank() {
  case "$1" in
    minimal) echo 1 ;;
    slim)    echo 2 ;;
    core)    echo 3 ;;
    full)    echo 4 ;;
    *)       echo 0 ;;
  esac
}

link_system_bin() {
  local linked=0
  if [ "$BIN_DIR" != "/usr/local/bin" ] && [ -d /usr/local/bin ] && [ -w /usr/local/bin ]; then
    local f name target
    for f in "${BIN_DIR}"/*; do
      if [ ! -x "$f" ] || [ ! -f "$f" ]; then continue; fi
      name="$(basename "$f")"
      target="/usr/local/bin/${name}"
      # Never clobber an existing non-symlink system binary
      if [ ! -e "$target" ] || [ -L "$target" ]; then
        ln -sf "$f" "$target"
        linked=1
      fi
    done
  fi
  return $((linked == 0 ? 1 : 0))
}

if [ "$FORCE" -eq 0 ] && [ "$ONLY_SET" -eq 0 ] && [ "$WITH_SKILL" -eq 0 ] && [ "$WITH_AGY_FAST" -eq 0 ] && [ "$WITH_ANDROID" -eq 0 ] && [ -x "${BIN_DIR}/peek-data" ] && [ -f "${BIN_DIR}/.installed-mode" ]; then
  PREV_MODE="$(cat "${BIN_DIR}/.installed-mode" 2>/dev/null || true)"
  if [ "$(mode_rank "$PREV_MODE")" -ge "$(mode_rank "$MODE")" ] && [ "$(mode_rank "$MODE")" -gt 0 ]; then
    if [ "$PREV_MODE" != "slim" ] || [ "$MODE" = "slim" ]; then
      LINKED_SYS=0
      if link_system_bin; then LINKED_SYS=1; fi
      if [ "$LINKED_SYS" -eq 1 ]; then
        echo "ok: ${PREV_MODE} (cached) -> /usr/local/bin"
      else
        echo "ok: ${PREV_MODE} (cached) -> ${BIN_DIR} (export PATH=\"${BIN_DIR}:\$PATH\")"
      fi
      exit 0
    fi
  fi
fi

# Ensure ~/.local/bin is on PATH for future interactive shells
for rc in "${HOME}/.bashrc" "${HOME}/.profile" "${HOME}/.zshrc"; do
  if [ -f "$rc" ] && ! grep -q 'HOME/.local/bin' "$rc"; then
    # shellcheck disable=SC2016
    echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$rc"
  fi
done

# Start optional agy-fast install in background to overlap with bundle/tool downloads
AGY_FAST_PID=""
if [ "$WITH_AGY_FAST" -eq 1 ]; then
  if [ -f "${AGY_FAST_DIR}/plugin.json" ] && [ "$FORCE" -eq 0 ]; then
    echo "agy-fast already installed at ${AGY_FAST_DIR}"
  elif ! command -v node >/dev/null 2>&1; then
    echo "WARN: skipping agy-fast (Node.js >= 20 is required)" >&2
  else
    AGY_NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
    if [ "${AGY_NODE_MAJOR:-0}" -lt 20 ]; then
      echo "WARN: skipping agy-fast (Node.js >= 20 required, found v$(node -v 2>/dev/null || echo unknown))" >&2
    else
      (fetch "https://raw.githubusercontent.com/INK-Q/agy-fast/main/install.sh" | sh) &
      AGY_FAST_PID=$!
    fi
  fi
fi

# Start optional official Android CLI install in background to overlap with downloads
ANDROID_CLI_PID=""
if [ "$WITH_ANDROID" -eq 1 ]; then
  if [ "$FORCE" -eq 0 ] && { command -v android >/dev/null 2>&1 || [ -x "${HOME}/.android/cli/bin/android" ]; }; then
    :
  else
    (fetch "https://dl.google.com/android/cli/latest/linux_x86_64/install.sh" | bash >/dev/null 2>&1) &
    ANDROID_CLI_PID=$!
  fi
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
  # 1. Install custom Python helpers (bin/*)
  for f in "${src}/bin/"*; do
    [ -f "$f" ] || continue
    local name
    name="$(basename "$f")"
    cp "$f" "${BIN_DIR}/${name}"
    chmod +x "${BIN_DIR}/${name}"
  done

  # 2. Install ai-kit (peek-data, diff-struct, fold-log) with zero build overhead
  rm -rf "${LIB_DIR}/ai_kit"
  cp -r "${src}/packages/ai-kit/src/ai_kit" "${LIB_DIR}/ai_kit"
  local entry cmd mod
  for entry in "peek-data:peek_data" "diff-struct:diff_struct" "fold-log:fold_log"; do
    cmd="${entry%%:*}"
    mod="${entry##*:}"
    cat > "${BIN_DIR}/${cmd}" <<'EOF'
#!/usr/bin/env python3
import os, sys
sys.path.insert(0, os.path.expanduser("~/.local/lib/ai-kit"))
EOF
    printf 'from ai_kit.%s import main\nraise SystemExit(main())\n' "$mod" >> "${BIN_DIR}/${cmd}"
    chmod +x "${BIN_DIR}/${cmd}"
  done

  # 2b. Optionally install cloud-token-tools skill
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

# Cache environment capabilities once (avoids 50+ redundant gh auth status / python3 spawns)
GH_AUTH_OK=0
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  GH_AUTH_OK=1
fi
HAS_JQ=0
if command -v jq >/dev/null 2>&1; then
  HAS_JQ=1
fi
HAS_UNZIP=0
if command -v unzip >/dev/null 2>&1; then
  HAS_UNZIP=1
fi

extract_zip() {
  local zipfile="$1" dest="$2"
  if [ "$HAS_UNZIP" -eq 1 ]; then
    unzip -qo "$zipfile" -d "$dest"
  else
    python3 -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$zipfile" "$dest"
  fi
}

match_release_asset() {
  local pattern="$1"
  if [ "$HAS_JQ" -eq 1 ]; then
    local url
    url="$(jq -r --arg pat "$pattern" '[.assets[]? | select(.name | test($pat)) | .browser_download_url][0] // empty')"
    if [ -n "$url" ]; then
      printf '%s\n' "$url"
      return 0
    fi
    return 1
  fi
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

# Helper: resolve latest GitHub release asset URL matching regex
gh_latest_url() {
  local repo="$1" pattern="$2" json=""
  if [ "$GH_AUTH_OK" -eq 1 ]; then
    json="$(gh api "repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -z "$json" ] && [ -n "${GITHUB_TOKEN:-}" ]; then
    json="$(fetch -H "Authorization: Bearer ${GITHUB_TOKEN}" "https://api.github.com/repos/${repo}/releases/latest" 2>/dev/null || true)"
  fi
  if [ -n "$json" ]; then
    printf '%s' "$json" | match_release_asset "$pattern" && return 0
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
  printf '%s' "$json" | match_release_asset "$pattern"
}

# Helper: download and extract a single binary from tar.gz / zip / raw
install_bin() {
  local cmd="$1" source="$2" pattern="${3:-}" bin_name="${4:-$1}"
  if [ "$FORCE" -eq 1 ]; then
    if [ -x "${BIN_DIR}/${cmd}" ]; then
      return 0
    fi
  else
    if command -v "$cmd" >/dev/null 2>&1; then
      return 0
    fi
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
      fetch "$url" | tar -xz -C "$work"
      ;;
    *.tar.xz)
      fetch "$url" | tar -xJ -C "$work"
      ;;
    *.gz)
      fetch "$url" | gzip -d > "${work}/${bin_name}"
      ;;
    *.zip)
      fetch "$url" -o "${work}/pkg.zip"
      extract_zip "${work}/pkg.zip" "$work"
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

# Helper: download libwebp once and install both cwebp and dwebp
install_webp() {
  local need=0
  if [ "$FORCE" -eq 1 ]; then
    if [ ! -x "${BIN_DIR}/cwebp" ] || [ ! -x "${BIN_DIR}/dwebp" ]; then need=1; fi
  else
    if ! command -v cwebp >/dev/null 2>&1 || ! command -v dwebp >/dev/null 2>&1; then need=1; fi
  fi
  [ "$need" -eq 1 ] || return 0
  local work="${TMP_DIR}/dl_libwebp"
  mkdir -p "$work"
  fetch "https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.5.0-linux-x86-64.tar.gz" | tar -xz -C "$work"
  local b found
  for b in cwebp dwebp; do
    found="$(find "$work" -type f -name "$b" | head -n 1)"
    if [ -n "$found" ]; then
      cp "$found" "${BIN_DIR}/${b}"
      chmod +x "${BIN_DIR}/${b}"
    fi
  done
}

# Helper: download an executable uber-JAR into ANDROID_LIB_DIR and create a wrapper in BIN_DIR
install_jar_tool() {
  local cmd="$1" repo="$2" pattern="$3"
  if [ "$FORCE" -eq 0 ] && command -v "$cmd" >/dev/null 2>&1; then
    return 0
  fi
  if [ "$FORCE" -eq 1 ] && [ -x "${BIN_DIR}/${cmd}" ] && [ -f "${ANDROID_LIB_DIR}/${cmd}.jar" ]; then
    return 0
  fi
  local url
  url="$(gh_latest_url "$repo" "$pattern")" || { echo "WARN: failed to resolve ${cmd} (${repo})" >&2; return 0; }
  mkdir -p "$ANDROID_LIB_DIR"
  fetch "$url" -o "${ANDROID_LIB_DIR}/${cmd}.jar" || { echo "WARN: failed to download ${cmd}" >&2; return 0; }
  cat > "${BIN_DIR}/${cmd}" <<EOF
#!/usr/bin/env bash
exec java -jar "${ANDROID_LIB_DIR}/${cmd}.jar" "\$@"
EOF
  chmod +x "${BIN_DIR}/${cmd}"
}

# Helper: download a ZIP tool bundle (bin/ + lib/) into ANDROID_LIB_DIR and symlink its CLI into BIN_DIR
install_zip_tool() {
  local cmd="$1" repo="$2" pattern="$3" bin_name="${4:-$1}"
  if [ "$FORCE" -eq 0 ] && command -v "$cmd" >/dev/null 2>&1; then
    return 0
  fi
  if [ "$FORCE" -eq 1 ] && [ -x "${BIN_DIR}/${cmd}" ] && [ -d "${ANDROID_LIB_DIR}/${cmd}" ]; then
    return 0
  fi
  local url dest
  url="$(gh_latest_url "$repo" "$pattern")" || { echo "WARN: failed to resolve ${cmd} (${repo})" >&2; return 0; }
  dest="${ANDROID_LIB_DIR}/${cmd}"
  rm -rf "$dest"
  mkdir -p "$dest"
  fetch "$url" -o "${TMP_DIR}/${cmd}.zip" || { echo "WARN: failed to download ${cmd}" >&2; return 0; }
  extract_zip "${TMP_DIR}/${cmd}.zip" "$dest"
  local found
  found="$(find "$dest" -type f -path "*/bin/${bin_name}" | head -n 1)"
  if [ -n "$found" ]; then
    chmod +x "$found"
    ln -sf "$found" "${BIN_DIR}/${cmd}"
  else
    echo "WARN: binary bin/${bin_name} not found in archive for ${cmd}" >&2
  fi
}

# Start Android JVM/npm host-extra installs in background BEFORE bundle download to overlap latency
ANDROID_BG_PIDS=()
if [ "$WITH_ANDROID" -eq 1 ]; then
  install_jar_tool detekt     "detekt/detekt"          'detekt-cli-.*-all\.jar$' &
  ANDROID_BG_PIDS+=($!)
  install_jar_tool bundletool "google/bundletool"      'bundletool-all-.*\.jar$' &
  ANDROID_BG_PIDS+=($!)
  install_zip_tool diffuse    "JakeWharton/diffuse"    'diffuse-.*\.zip$' "diffuse" &
  ANDROID_BG_PIDS+=($!)
  install_zip_tool jadx       "skylot/jadx"            '^jadx-[0-9].*\.zip$' "jadx" &
  ANDROID_BG_PIDS+=($!)
  install_zip_tool maestro    "mobile-dev-inc/Maestro" '^maestro\.zip$' "maestro" &
  ANDROID_BG_PIDS+=($!)

  if command -v npm >/dev/null 2>&1; then
    if [ "$FORCE" -eq 1 ] || ! command -v svgo >/dev/null 2>&1 || ! command -v svg2vectordrawable >/dev/null 2>&1; then
      (
        mkdir -p "${ANDROID_LIB_DIR}/npm"
        npm install --prefer-offline --no-package-lock --omit=dev --no-audit --no-fund --silent --prefix "${ANDROID_LIB_DIR}/npm" svgo svg2vectordrawable >/dev/null 2>&1
        for nb in svgo svg2vectordrawable s2v; do
          if [ -x "${ANDROID_LIB_DIR}/npm/node_modules/.bin/${nb}" ]; then
            ln -sf "${ANDROID_LIB_DIR}/npm/node_modules/.bin/${nb}" "${BIN_DIR}/${nb}"
          fi
        done
      ) &
      ANDROID_BG_PIDS+=($!)
    fi
  fi
fi

# Helper: download large bundle via 8-way parallel HTTP Range chunks (falls back to single stream)
download_bundle_parts() {
  local url="$1" out_prefix="$2"
  rm -f "${out_prefix}"_*
  local eff size
  eff="$(fetch -o /dev/null -w '%{url_effective}' -r 0-0 "$url" 2>/dev/null || true)"
  if [ -n "$eff" ]; then
    size="$(fetch -I "$eff" 2>/dev/null | awk 'tolower($1)=="content-length:"{gsub("\r",""); print $2}' | tail -n 1 || true)"
  else
    size=""
  fi
  if [ -n "$size" ] && [ "$size" -ge 16777216 ] 2>/dev/null; then
    local n=8 chunk s e i rc=0
    chunk=$(( (size + n - 1) / n ))
    local rpids=()
    for ((i = 0; i < n; i++)); do
      s=$(( i * chunk ))
      e=$(( s + chunk - 1 ))
      [ "$e" -ge "$size" ] && e=$(( size - 1 ))
      [ "$s" -gt "$e" ] && break
      fetch -r "${s}-${e}" "$eff" -o "${out_prefix}_${i}" 2>/dev/null &
      rpids+=($!)
    done
    for p in "${rpids[@]}"; do
      wait "$p" || rc=1
    done
    if [ "$rc" -eq 0 ]; then
      return 0
    fi
    rm -f "${out_prefix}"_*
  fi
  fetch "$url" -o "${out_prefix}_0" 2>/dev/null
}

extract_bundle_stream() {
  local ext="$1"
  if [ "$ext" = "tar.zst" ]; then
    zstd -d -q | tar -xf - -C "$BIN_DIR"
  elif command -v pigz >/dev/null 2>&1; then
    pigz -dc | tar -xf - -C "$BIN_DIR"
  else
    tar -xzf - -C "$BIN_DIR"
  fi
}

# 3. Fast path: single-request (or 8-way parallel Range) all-in-one prebuilt bundle from GitHub Releases
#    - Prefers .tar.zst when zstd is available (smaller download + 3-5x faster extract)
#    - Uses 8-way parallel HTTP Range chunks for bundles >= 16 MB (~3x faster over GitHub CDN)
#    - Verifies SHA256 zero-copy from chunks without writing a concatenated archive to disk
#    - Unpacks bundled ai_kit + SKILL.md when present, avoiding a separate repo archive download
BUNDLE_INSTALLED=0
if [ "$USE_BUNDLE" -eq 1 ]; then
  BUNDLE_BASE="https://github.com/${REPO}/releases/download/${BUNDLE_TAG}"
  EXTS=("tar.gz")
  if command -v zstd >/dev/null 2>&1; then
    EXTS=("tar.zst" "tar.gz")
  fi

  # Fetch SHA256SUMS.txt in background in parallel with the bundle download
  SUMS_PID=""
  if [ "$NO_VERIFY" -eq 0 ] && command -v sha256sum >/dev/null 2>&1; then
    fetch "${BUNDLE_BASE}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt" 2>/dev/null &
    SUMS_PID=$!
  fi

  for ext in "${EXTS[@]}"; do
    BUNDLE_NAME="${MODE}-linux-x86_64.${ext}"
    PART_PREFIX="${TMP_DIR}/bpart"
    if download_bundle_parts "${BUNDLE_BASE}/${BUNDLE_NAME}" "$PART_PREFIX"; then
      VERIFY_OK=1
      if [ "$NO_VERIFY" -eq 0 ] && command -v sha256sum >/dev/null 2>&1; then
        if [ -n "$SUMS_PID" ]; then
          wait "$SUMS_PID" 2>/dev/null || true
          SUMS_PID=""
        fi
        if [ -s "${TMP_DIR}/SHA256SUMS.txt" ]; then
          EXPECTED_SHA="$(awk -v name="$BUNDLE_NAME" '$2 == name { print $1; exit }' "${TMP_DIR}/SHA256SUMS.txt")"
          if [ -n "$EXPECTED_SHA" ]; then
            ACTUAL_SHA="$(cat "${PART_PREFIX}"_* | sha256sum | awk '{print $1}')"
            if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
              echo "WARN: bundle SHA256 verification failed; falling back to upstream downloads" >&2
              VERIFY_OK=0
            fi
          fi
        fi
      fi
      if [ "$VERIFY_OK" -eq 1 ]; then
        if cat "${PART_PREFIX}"_* | extract_bundle_stream "$ext"; then
          BUNDLE_INSTALLED=1
          rm -f "${PART_PREFIX}"_*
          break
        fi
      fi
      rm -f "${PART_PREFIX}"_*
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
    chmod +x "${BIN_DIR}"/* 2>/dev/null || true
  fi
fi

# Fetch repo tarball only if custom helpers were not installed locally or via all-in-one bundle
if [ "$CUSTOM_INSTALLED" -eq 0 ]; then
  mkdir -p "${TMP_DIR}/repo"
  fetch "https://github.com/${REPO}/archive/${REF}.tar.gz" | tar -xz --strip-components=1 -C "${TMP_DIR}/repo"
  install_custom_from_repo "${TMP_DIR}/repo"
fi

# 4. Fallback or --only mode: install requested binaries in parallel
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

  # Heavy / large binaries first (LPT scheduling reduces tail latency in parallel downloads)
  spawn_if full    duckdb      "duckdb/duckdb"            'duckdb[-_]cli-linux-amd64\.tar\.gz$'               "duckdb"
  spawn_if full    osv-scanner "google/osv-scanner"       '^osv-scanner_linux_amd64$'                           "osv-scanner"
  spawn_if full    qsv         "dathere/qsv"              'qsv-.*-x86_64-unknown-linux-musl\.zip$'              "qsv"
  spawn_if full    ktlint      "pinterest/ktlint"         '^ktlint$'                                          "ktlint"
  spawn_if full    ktfmt       "facebook/ktfmt"           'ktfmt-linux-x86_64-.*\.tar\.gz$'                   "ktfmt"
  if should_install cwebp full || should_install dwebp full; then
    install_webp &
    PIDS+=($!)
  fi
  spawn_if full    xerj        "xerj-org/xerj"            'xerj-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    biome       "biomejs/biome"            '^biome-linux-x64-musl$'                            "biome"
  spawn_if core    gh          "cli/cli"                  'gh_.*_linux_amd64\.tar\.gz$'
  spawn_if core    ast-grep    "ast-grep/ast-grep"        'app-x86_64-unknown-linux-gnu\.zip$'                "ast-grep"
  spawn_if core    ruff        "astral-sh/ruff"           'ruff-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if core    difft       "Wilfred/difftastic"       'difft-.*x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if minimal uv          "astral-sh/uv"             'uv-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if slim    tokei       "https://github.com/XAMPPRocky/tokei/releases/download/v12.1.2/tokei-x86_64-unknown-linux-musl.tar.gz"
  spawn_if full    rga         "phiresky/ripgrep-all"     'ripgrep_all-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    code2prompt "mufeedvh/code2prompt"     '^code2prompt-x86_64-unknown-linux-gnu$'              "code2prompt"
  spawn_if full    hadolint    "hadolint/hadolint"        '^hadolint-linux-x86_64$'                             "hadolint"
  spawn_if full    ty          "astral-sh/ty"             'ty-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    gitleaks    "gitleaks/gitleaks"        'gitleaks_.*_linux_x64\.tar\.gz$'
  spawn_if full    hl          "pamburus/hl"              'hl-linux-x86_64-musl\.tar\.gz$'
  spawn_if full    hurl        "Orange-OpenSource/hurl"   'hurl-.*-x86_64-unknown-linux-gnu\.tar\.gz$'
  spawn_if full    yek         "bodo-run/yek"             'yek-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    snip        "edouard-claude/snip"      'snip_.*_linux_amd64\.tar\.gz$'

  # Slim tier (ultra-light search & repo exploration; also included in core/full)
  spawn_if slim    rtk         "rtk-ai/rtk"               'rtk-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if slim    rg          "BurntSushi/ripgrep"       'ripgrep-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if slim    fd          "sharkdp/fd"               'fd-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if slim    eza         "eza-community/eza"        'eza_x86_64-unknown-linux-musl\.tar\.gz$'

  if [ "$MODE" = "minimal" ]; then
    spawn_if minimal rtk       "rtk-ai/rtk"               'rtk-x86_64-unknown-linux-musl\.tar\.gz$'
  fi

  # Core tier (remaining fast/small binaries)
  spawn_if core    shellcheck  "koalaman/shellcheck"      'shellcheck-.*\.linux\.x86_64\.tar\.xz$'
  spawn_if core    scc         "boyter/scc"               'scc_Linux_x86_64\.tar\.gz$'
  spawn_if core    yq          "mikefarah/yq"             'yq_linux_amd64$'                                   "yq"
  spawn_if core    jq          "jqlang/jq"                '^jq-linux-amd64$'                                  "jq"
  spawn_if core    sd          "chmln/sd"                 'sd-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if core    mdq         "yshavit/mdq"              'mdq-linux-x64-musl\.tar\.gz$'
  spawn_if core    htmlq       "mgdm/htmlq"               'htmlq-x86_64-linux\.tar\.gz$'

  # Full tier (remaining fast/small binaries)
  spawn_if full    mlr         "johnkerl/miller"          'miller-.*-linux-amd64\.tar\.gz$'
  spawn_if full    dasel       "TomWright/dasel"          'dasel_linux_amd64$'                                "dasel"
  spawn_if full    lychee      "lycheeverse/lychee"       'lychee-.*x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    ruplacer    "your-tools/ruplacer"      'ruplacer-.*x86_64-unknown-linux-gnu\.tar\.xz$'
  spawn_if full    f2          "ayoisaiah/f2"             'f2_.*_linux_amd64\.tar\.gz$'
  spawn_if full    just        "casey/just"               'just-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    xh          "ducaale/xh"               'xh-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    oxipng      "oxipng/oxipng"            'oxipng-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    resvg       "linebender/resvg"         '^resvg-linux-x86_64\.tar\.gz$'
  spawn_if full    gron        "tomnomnom/gron"           'gron-linux-amd64-.*\.tgz$'
  spawn_if full    actionlint  "rhysd/actionlint"         'actionlint_.*_linux_amd64\.tar\.gz$'
  spawn_if full    taplo       "tamasfe/taplo"            'taplo-linux-x86_64\.gz$'                             "taplo"
  spawn_if full    shfmt       "mvdan/sh"                 'shfmt_.*_linux_amd64$'                               "shfmt"
  spawn_if full    hyperfine     "sharkdp/hyperfine"            'hyperfine-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    delta         "dandavison/delta"             'delta-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    ouch          "ouch-org/ouch"                '^ouch-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    dust          "bootandy/dust"                'dust-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    duf           "muesli/duf"                   'duf_.*_linux_x86_64\.tar\.gz$'
  spawn_if full    procs         "dalance/procs"                'procs-.*-x86_64-linux\.zip$'
  spawn_if full    choose        "theryangeary/choose"          '^choose-x86_64-unknown-linux-musl$'                 "choose"
  spawn_if full    bat           "sharkdp/bat"                  'bat-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    csview        "wfxr/csview"                  'csview-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    zizmor        "zizmorcore/zizmor"            '^zizmor-x86_64-unknown-linux-gnu\.tar\.gz$'
  spawn_if full    dotenv-linter "dotenv-linter/dotenv-linter"  '^dotenv-linter-linux-x86_64\.tar\.gz$'
  spawn_if full    doggo         "mr-karan/doggo"               '^doggo-linux-x86_64\.tar\.gz$'
  spawn_if full    watchexec     "watchexec/watchexec"          'watchexec-.*-x86_64-unknown-linux-musl\.tar\.xz$'
  spawn_if full    pastel        "sharkdp/pastel"               'pastel-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    oha           "hatoo/oha"                    '^oha-linux-amd64$'                                  "oha"
  spawn_if full    typos         "crate-ci/typos"               'typos-.*-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    websocat      "vi/websocat"                  '^websocat\.x86_64-unknown-linux-musl$'                "websocat"
  spawn_if full    jc            "kellyjonbrazil/jc"            'jc-.*-linux-x86_64\.tar\.gz$'
  spawn_if full    agrind        "rcoh/angle-grinder"           '^agrind-x86_64-unknown-linux-musl\.tar\.gz$'
  spawn_if full    fend          "printfn/fend"                 'fend-.*-linux-x86_64-musl\.zip$'
  spawn_if full    dprint        "dprint/dprint"                '^dprint-x86_64-unknown-linux-musl\.zip$'
  spawn_if full    rust-parallel "aaronriekenberg/rust-parallel" '^rust-parallel-x86_64-unknown-linux-gnu\.tar\.gz$'
  spawn_if full    step          "smallstep/cli"                '^step_linux_amd64\.tar\.gz$'

  for pid in "${PIDS[@]}"; do
    wait "$pid" || true
  done
fi

# Convenience alias: sg -> ast-grep if available
if [ -x "${BIN_DIR}/ast-grep" ]; then
  ln -sf "ast-grep" "${BIN_DIR}/sg"
fi

# Record installed tier for idempotent re-runs
if [ "$ONLY_SET" -eq 0 ]; then
  printf '%s\n' "$MODE" > "${BIN_DIR}/.installed-mode"
fi

# Optional: ensure native Android/Kotlin binaries (fast no-op if already present from bundle)
# and wait for early background Android JVM/npm/CLI installs
if [ "$WITH_ANDROID" -eq 1 ]; then
  ANDROID_PIDS=()
  install_bin ktlint "pinterest/ktlint" '^ktlint$' "ktlint" &
  ANDROID_PIDS+=($!)
  install_bin ktfmt  "facebook/ktfmt"   'ktfmt-linux-x86_64-.*\.tar\.gz$' "ktfmt" &
  ANDROID_PIDS+=($!)
  install_bin resvg  "linebender/resvg" '^resvg-linux-x86_64\.tar\.gz$' &
  ANDROID_PIDS+=($!)
  install_bin oxipng "oxipng/oxipng"    'oxipng-.*-x86_64-unknown-linux-musl\.tar\.gz$' &
  ANDROID_PIDS+=($!)
  install_webp &
  ANDROID_PIDS+=($!)

  for pid in "${ANDROID_PIDS[@]}" "${ANDROID_BG_PIDS[@]}"; do
    wait "$pid" || true
  done

  if [ -n "${ANDROID_CLI_PID:-}" ]; then
    wait "$ANDROID_CLI_PID" || echo "WARN: failed to install official android CLI" >&2
  fi
  if [ -x "${HOME}/.android/cli/bin/android" ]; then
    ln -sf "${HOME}/.android/cli/bin/android" "${BIN_DIR}/android"
  fi
fi

# Wait for background agy-fast install if started earlier
if [ -n "${AGY_FAST_PID:-}" ]; then
  if wait "$AGY_FAST_PID"; then
    echo "agy-fast installed to ${AGY_FAST_DIR}"
  else
    echo "WARN: failed to install agy-fast from INK-Q/agy-fast" >&2
  fi
fi

# Auto-symlink into /usr/local/bin when writable (e.g. root in AI Studio Build / containers)
# so non-interactive shells find all tools without `export PATH=...`
LINKED_SYS=0
if link_system_bin; then LINKED_SYS=1; fi

LABEL="$MODE"
[ "$ONLY_SET" -eq 1 ] && LABEL="only:${ONLY_TOOLS:-none}"
COUNT="$(find "${BIN_DIR}" -maxdepth 1 -mindepth 1 ! -name '.*' | wc -l | tr -d ' ')"
if [ "$LINKED_SYS" -eq 1 ]; then
  echo "ok: ${LABEL} (${COUNT} tools) -> /usr/local/bin"
else
  echo "ok: ${LABEL} (${COUNT} tools) -> ${BIN_DIR} (export PATH=\"${BIN_DIR}:\$PATH\")"
fi
if [ "$VERBOSE" -eq 1 ]; then
  find "${BIN_DIR}" -maxdepth 1 -mindepth 1 ! -name '.*' -printf '%f\n' | sort | tr '\n' ' '; echo
fi
