#!/usr/bin/env bash
set -euo pipefail

# Google AI Studio diff-installer for Web & Android 16+ development.
# Detects what is already installed in the active container (Web Node.js or Android),
# skips every existing binary, and installs ONLY the missing tools via install.sh --only.
#
# Usage:
#   bash scripts/ai-studio-setup.sh [--profile both|web|android] [--check | --dry-run]
#                                   [--with-skill] [--no-rc] [--no-npm] [--jobs N] [--ref <branch|tag>]

REPO_RAW_BASE="https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools"
PROFILE="both"
CHECK_ONLY=0
DRY_RUN=0
WITH_SKILL=0
NO_RC=0
NO_NPM=0
JOBS=""
REF=""

while [ $# -gt 0 ]; do
  case "$1" in
    --profile)
      shift
      PROFILE="${1:-both}"
      ;;
    --profile=*)
      PROFILE="${1#*=}"
      ;;
    --both)    PROFILE="both" ;;
    --web)     PROFILE="web" ;;
    --android) PROFILE="android" ;;
    --check)   CHECK_ONLY=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --with-skill) WITH_SKILL=1 ;;
    --no-rc)   NO_RC=1 ;;
    --no-npm)  NO_NPM=1 ;;
    --jobs)
      shift
      JOBS="${1:-}"
      ;;
    --jobs=*)
      JOBS="${1#*=}"
      ;;
    --ref)
      shift
      REF="${1:-}"
      ;;
    --ref=*)
      REF="${1#*=}"
      ;;
    -h|--help)
      cat <<'EOF'
Usage: scripts/ai-studio-setup.sh [options]

Profiles:
  --profile both     Modern Web + Android 16+ diff tools (default)
  --profile web      Modern Web / PWA diff tools only
  --profile android  Android 16+ (API 36+) CLI diff tools only

Modes:
  --check            Read-only environment audit (container type, host tools, missing diff)
  --dry-run          Print the exact install.sh --only command without executing it

Options:
  --with-skill       Also install agent SKILL.md
  --no-rc            Skip shell rc PATH edits
  --no-npm           Skip npm-backed CLIs (tsc, tsx, eslint, taze, serwist)
  --jobs <N>         Pass concurrency limit to install.sh
  --ref <branch|tag> Pin install.sh ref when fetching remotely
EOF
      exit 0
      ;;
    *)
      echo "WARN: ignoring unknown option: $1" >&2
      ;;
  esac
  shift
done

case "$PROFILE" in
  both|web|android) ;;
  *)
    echo "ERROR: invalid --profile '${PROFILE}' (expected: both, web, android)" >&2
    exit 1
    ;;
esac

if [ -n "$JOBS" ] && ! [[ "$JOBS" =~ ^[0-9]+$ ]]; then
  echo "ERROR: invalid --jobs '${JOBS}' (expected integer)" >&2
  exit 1
fi

if [ -n "$REF" ] && { [[ ! "$REF" =~ ^[A-Za-z0-9._/-]+$ ]] || [[ "$REF" == *".."* ]]; }; then
  echo "ERROR: invalid --ref '${REF}'" >&2
  exit 1
fi

# Include ~/.local/bin so repeated checks recognize previously installed tools
export PATH="${HOME}/.local/bin:${PATH}"

COMMON_TOOLS=(
  uv rtk rg fd tokei eza sd yq jq xq difft ast-grep ruff
  bat delta hyperfine gh gitleaks betterleaks opengrep trivy actionlint zizmor
  typos scc dotenv-linter tombi shfmt shellcheck watchexec fzf
  zoxide ouch age sops jwt mkcert step tspin dua
  dysk csview erd sad hck jaq
  git-absorb xcp jnv rumdl hk
)
WEB_TOOLS=(
  biome dprint tsc tsx eslint taze serwist xh hurl websocat grpcurl doggo resvg oxipng
  pastel htmlq mdq lychee duckdb mlr fx oha qrtool glow
)
ANDROID_TOOLS=(
  adb aapt2 apksigner bundletool jadx ktlint sqlite3 hexyl
)

DESIRED=("${COMMON_TOOLS[@]}")
case "$PROFILE" in
  web)     DESIRED+=("${WEB_TOOLS[@]}") ;;
  android) DESIRED+=("${ANDROID_TOOLS[@]}") ;;
  both)    DESIRED+=("${WEB_TOOLS[@]}" "${ANDROID_TOOLS[@]}") ;;
esac

# Detect likely AI Studio container flavor without mutating state
HAS_NODE=0; command -v node >/dev/null 2>&1 && HAS_NODE=1
HAS_JAVA=0; command -v java >/dev/null 2>&1 && HAS_JAVA=1
HAS_ADB=0;  command -v adb  >/dev/null 2>&1 && HAS_ADB=1
HAS_GRADLE=0; command -v gradle >/dev/null 2>&1 && HAS_GRADLE=1

if [ "$HAS_JAVA" -eq 1 ] && { [ "$HAS_ADB" -eq 1 ] || [ "$HAS_GRADLE" -eq 1 ]; }; then
  RUNTIME_KIND="android"
elif [ "$HAS_NODE" -eq 1 ]; then
  RUNTIME_KIND="web"
else
  RUNTIME_KIND="generic-linux"
fi

HOST_PRESENT=()
for cmd in node npm bun yarn tsx firebase playwright-cli ffmpeg python3 git java javac gradle adb sdkmanager; do
  if command -v "$cmd" >/dev/null 2>&1; then
    HOST_PRESENT+=("$cmd")
  fi
done

OK_TOOLS=()
MISSING_TOOLS=()
for cmd in "${DESIRED[@]}"; do
  if [ "$NO_NPM" -eq 1 ]; then
    case "$cmd" in
      tsc|tsx|eslint|taze|serwist) continue ;;
    esac
  fi
  if command -v "$cmd" >/dev/null 2>&1; then
    OK_TOOLS+=("$cmd")
  else
    MISSING_TOOLS+=("$cmd")
  fi
done

MISSING_CSV=""
if [ "${#MISSING_TOOLS[@]}" -gt 0 ]; then
  OLD_IFS="$IFS"
  IFS=','
  MISSING_CSV="${MISSING_TOOLS[*]}"
  IFS="$OLD_IFS"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOCAL_INSTALLER="${SCRIPT_DIR}/../install.sh"
INSTALL_ARGS=("--only" "${MISSING_CSV}" "--no-gh-login")
[ "$WITH_SKILL" -eq 1 ] && INSTALL_ARGS+=("--with-skill")
[ "$NO_RC" -eq 1 ] && INSTALL_ARGS+=("--no-rc")
[ "$NO_NPM" -eq 1 ] && INSTALL_ARGS+=("--no-npm")
[ -n "$JOBS" ] && INSTALL_ARGS+=("--jobs" "$JOBS")
[ -n "$REF" ] && INSTALL_ARGS+=("--ref" "$REF")

if [ "$CHECK_ONLY" -eq 1 ] || [ "$DRY_RUN" -eq 1 ]; then
  echo "GOOGLE_RUNTIME=${GOOGLE_RUNTIME:-unknown}"
  echo "DETECTED_CONTAINER=${RUNTIME_KIND}"
  echo "PROFILE=${PROFILE}"
  echo "HOST_TOOLS=${HOST_PRESENT[*]:-none}"
  echo "ALREADY_OK=${#OK_TOOLS[@]}"
  echo "MISSING_COUNT=${#MISSING_TOOLS[@]}"
  echo "MISSING=${MISSING_CSV}"
  if [ "${#MISSING_TOOLS[@]}" -eq 0 ]; then
    echo "STATUS=up-to-date (nothing to install)"
  elif [ -f "$LOCAL_INSTALLER" ]; then
    echo "INSTALL_CMD=bash \"${LOCAL_INSTALLER}\" ${INSTALL_ARGS[*]}"
  else
    URL_REF="${REF:-main}"
    echo "INSTALL_CMD=curl -fsSL ${REPO_RAW_BASE}/${URL_REF}/install.sh | bash -s -- ${INSTALL_ARGS[*]}"
  fi
  exit 0
fi

if [ "${#MISSING_TOOLS[@]}" -eq 0 ]; then
  echo "Google AI Studio (${PROFILE}): all desired tools are already installed."
  exit 0
fi

echo "Detected container: ${RUNTIME_KIND} (profile: ${PROFILE})"
echo "Host tools: ${HOST_PRESENT[*]:-none}"
echo "Skipping ${#OK_TOOLS[@]} already-installed tool(s); installing ${#MISSING_TOOLS[@]} missing tool(s): ${MISSING_CSV}"

if [ -f "$LOCAL_INSTALLER" ]; then
  exec bash "$LOCAL_INSTALLER" "${INSTALL_ARGS[@]}"
fi

URL_REF="${REF:-main}"
curl -fsSL "${REPO_RAW_BASE}/${URL_REF}/install.sh" | bash -s -- "${INSTALL_ARGS[@]}"
