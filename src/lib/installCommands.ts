export type InstallPlatform = 'linux' | 'android' | 'windows';
export type InstallMode =
  | 'full'
  | 'android-dev'
  | 'core'
  | 'ai-studio'
  | 'slim'
  | 'minimal'
  | 'only';
export type JobsPreset = 'auto' | '4' | '8' | '12';
export type DeliveryMode = 'universal' | 'bundle-direct' | 'agct' | 'safe-steps' | 'oneliner';
export type DownloadTarget = 'cache' | 'cwd';

export interface InstallCommandOptions {
  platform: InstallPlatform;
  mode: InstallMode;
  selectedTools: string[];
  ref: string;
  withSkill: boolean;
  fast: boolean;
  verify: boolean;
  noBundle: boolean;
  noGhLogin: boolean;
  noPkg: boolean;
  noNpm?: boolean;
  noLink: boolean;
  force: boolean;
  noRc: boolean;
  jobs: JobsPreset;
  useCache: boolean;
  downloadTarget: DownloadTarget;
}

export interface InstallStep {
  id: 'download' | 'verify' | 'extract' | 'path' | 'preflight' | 'install' | 'gh-auth';
  label: string;
  note: string;
  command: string;
  optional?: boolean;
}

const REPO_RAW_BASE =
  'https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools';
const REPO_BUNDLE_BASE =
  'https://github.com/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest';

export function sanitizeGitRef(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/^[A-Za-z0-9._/-]+$/.test(trimmed) || trimmed.includes('..')) {
    return '';
  }
  return trimmed;
}

function resolveBundleTier(mode: InstallMode): string {
  if (mode === 'ai-studio') return 'slim';
  if (mode === 'only') return 'full';
  return mode;
}

const GH_LOGIN_CMD =
  'env -u GITHUB_TOKEN -u GH_TOKEN gh auth login --hostname github.com --git-protocol https --scopes repo --web && env -u GITHUB_TOKEN -u GH_TOKEN gh auth setup-git --hostname github.com';

const GH_ENSURE_CMD =
  '(env -u GITHUB_TOKEN -u GH_TOKEN gh auth status --hostname github.com >/dev/null 2>&1 || env -u GITHUB_TOKEN -u GH_TOKEN gh auth login --hostname github.com --git-protocol https --scopes repo --web) && env -u GITHUB_TOKEN -u GH_TOKEN gh auth setup-git --hostname github.com';

export const STANDALONE_GH_AUTH_COMMANDS = {
  agctAuth: 'agct auth',
  ghWebLogin: GH_LOGIN_CMD,
  agctTokenFile: 'agct auth --token-file ~/.config/agct/gh_token',
} as const;

function buildShellArgs(
  opts: InstallCommandOptions,
  cleanRef: string,
  forceNoGhLogin: boolean,
): string[] {
  const args: string[] = [];
  if (opts.mode === 'only') {
    const safeTools = opts.selectedTools
      .map((t) => t.trim())
      .filter((t) => /^[A-Za-z0-9._+-]+$/.test(t));
    const tools = safeTools.length ? safeTools.join(',') : 'fzf,ouch,xh,dua';
    args.push(`--only ${tools}`);
  } else {
    args.push(`--${opts.mode}`);
  }
  if (opts.platform === 'linux') {
    if (opts.mode === 'ai-studio' && opts.verify) args.push('--verify');
    if (opts.mode !== 'ai-studio' && opts.fast) args.push('--fast');
    if (opts.noBundle) args.push('--no-bundle');
    if (opts.noNpm) args.push('--no-npm');
    if (opts.noGhLogin || forceNoGhLogin) args.push('--no-gh-login');
  } else if (opts.platform === 'android') {
    if (opts.noPkg) args.push('--no-pkg');
    if (opts.noLink) args.push('--no-link');
  }
  if (opts.force) args.push('--force');
  if (opts.noRc) args.push('--no-rc');
  if (opts.useCache) args.push('--cache');
  if (opts.jobs !== 'auto') args.push(`--jobs ${opts.jobs}`);
  if (opts.withSkill) args.push('--with-skill');
  if (cleanRef) args.push(`--ref ${cleanRef}`);
  return args;
}

export function buildOneLinerCommand(opts: InstallCommandOptions): string {
  const cleanRef = sanitizeGitRef(opts.ref);
  if (opts.platform === 'windows') {
    const refUrl = cleanRef || 'main';
    if (!opts.withSkill && !cleanRef) {
      return `irm ${REPO_RAW_BASE}/main/install.ps1 | iex`;
    }
    const flags = [
      opts.withSkill ? '-WithSkill' : '',
      cleanRef ? `-Ref "${cleanRef}"` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return `& ([scriptblock]::Create((irm ${REPO_RAW_BASE}/${refUrl}/install.ps1))) ${flags}`.trim();
  }

  const args = buildShellArgs(opts, cleanRef, false);
  const urlRef = cleanRef || 'main';
  const base = `curl -fsSL ${REPO_RAW_BASE}/${urlRef}/install.sh | bash -s -- ${args.join(' ')}`;
  return opts.platform === 'linux' ? `${base} && export PATH="$HOME/.local/bin:$PATH"` : base;
}

export type BundleLayout = 'legacy' | 'home';

export interface BundleDirectOptions {
  layout?: BundleLayout;
}

export function buildBundleDirectSteps(
  opts: InstallCommandOptions,
  bundleOpts: BundleDirectOptions = {},
): InstallStep[] {
  const layout: BundleLayout = bundleOpts.layout ?? 'legacy';
  const bundleTier = resolveBundleTier(opts.mode);
  const bundleName =
    layout === 'home'
      ? `${bundleTier}-home-linux-x86_64.tar.gz`
      : `${bundleTier}-linux-x86_64.tar.gz`;
  const isCache = opts.downloadTarget === 'cache';
  const workDir = isCache ? '$HOME/.cache/agct' : '.';
  const archivePath = isCache ? `${workDir}/${bundleName}` : `./${bundleName}`;
  const sumsPath = isCache ? `${workDir}/SHA256SUMS.txt` : './SHA256SUMS.txt';

  const downloadCmd =
    layout === 'home'
      ? isCache
        ? `mkdir -p "${workDir}" && curl -fsSL ${REPO_BUNDLE_BASE}/${bundleName} -o "${archivePath}" ${REPO_BUNDLE_BASE}/SHA256SUMS.txt -o "${sumsPath}"`
        : `curl -fsSL ${REPO_BUNDLE_BASE}/${bundleName} -o "${archivePath}" ${REPO_BUNDLE_BASE}/SHA256SUMS.txt -o "${sumsPath}"`
      : isCache
        ? `mkdir -p "$HOME/.local/bin" "${workDir}" && curl -fsSL ${REPO_BUNDLE_BASE}/${bundleName} -o "${archivePath}" ${REPO_BUNDLE_BASE}/SHA256SUMS.txt -o "${sumsPath}"`
        : `mkdir -p "$HOME/.local/bin" && curl -fsSL ${REPO_BUNDLE_BASE}/${bundleName} -o "${archivePath}" ${REPO_BUNDLE_BASE}/SHA256SUMS.txt -o "${sumsPath}"`;

  const verifyCmd = isCache
    ? `awk -v f="${bundleName}" '$2==f||$2=="*"f' "${sumsPath}" | (cd "${workDir}" && sha256sum -c -)`
    : `awk -v f="${bundleName}" '$2==f||$2=="*"f' "${sumsPath}" | sha256sum -c -`;

  if (layout === 'home') {
    return [
      {
        id: 'download',
        label: 'Step 1 · Home直展開バンドル＆チェックサム取得（curl のみ）',
        note: `install.sh を使わず ${bundleName}（.local/bin + ai_kit + agct 同梱）と SHA256SUMS.txt を1回の curl で取得します。`,
        command: downloadCmd,
      },
      {
        id: 'verify',
        label: 'Step 2 · SHA256 検証（推奨・読み取り専用）',
        note: 'ダウンロードしたアーカイブが公式チェックサムと一致することを確認します。',
        command: verifyCmd,
        optional: true,
      },
      {
        id: 'extract',
        label: 'Step 3 · 専用フォルダへ展開（~/.local/agct）',
        note: 'ホーム直下（~）への展開を避け、~/.local/agct へ安全に展開します（mv や .bundle-meta 削除は不要）。',
        command: `mkdir -p "$HOME/.local/agct" && tar -xzf "${archivePath}" -C "$HOME/.local/agct"`,
      },
      {
        id: 'path',
        label: 'Step 4 · PATH 反映＆環境診断（agct doctor）',
        note: 'PATH を通し、同梱の agct doctor でツール数・ai_kit・GitHub 認証状態を確認します。',
        command: 'export PATH="$HOME/.local/agct/.local/bin:$PATH" && agct doctor',
      },
      {
        id: 'gh-auth',
        label: 'Step 5 · GitHub ブラウザ連携（agct auth）',
        note: '未ログインまたは repo スコープ不足のときだけブラウザ OAuth 認証と git 認証ヘルパー設定を自動実行します。',
        command: 'agct auth',
        optional: true,
      },
    ];
  }

  const skillMove = opts.withSkill
    ? ' && ([ ! -f "$HOME/.local/bin/.bundle-meta/SKILL.md" ] || (mkdir -p "$HOME/.agents/skills/cloud-token-tools" && mv "$HOME/.local/bin/.bundle-meta/SKILL.md" "$HOME/.agents/skills/cloud-token-tools/SKILL.md"))'
    : '';
  const extractCmd = `mkdir -p "$HOME/.local/bin" "$HOME/.local/lib/ai-kit" && tar -xzf "${archivePath}" -C "$HOME/.local/bin" && ([ ! -d "$HOME/.local/bin/.bundle-meta/ai_kit" ] || (rm -rf "$HOME/.local/lib/ai-kit/ai_kit" && mv "$HOME/.local/bin/.bundle-meta/ai_kit" "$HOME/.local/lib/ai-kit/ai_kit"))${skillMove} && rm -rf "$HOME/.local/bin/.bundle-meta"`;

  const pathCmd =
    'export PATH="$HOME/.local/bin:$PATH" && echo "installed: $(ls "$HOME/.local/bin" | wc -l) tools"';

  return [
    {
      id: 'download',
      label: 'Step 1 · バンドル＆チェックサム取得（curl のみ）',
      note: `install.sh を使わず ${bundleName} と SHA256SUMS.txt を直接取得します。`,
      command: downloadCmd,
    },
    {
      id: 'verify',
      label: 'Step 2 · SHA256 検証（推奨・読み取り専用）',
      note: 'ダウンロードしたアーカイブが公式チェックサムと一致することを確認します。',
      command: verifyCmd,
      optional: true,
    },
    {
      id: 'extract',
      label: 'Step 3 · tar 直接展開＆ ai_kit 配置（スクリプト不使用）',
      note: 'bash install.sh を実行せずに ~/.local/bin と ~/.local/lib/ai-kit へ展開します。',
      command: extractCmd,
    },
    {
      id: 'path',
      label: 'Step 4 · PATH 反映＆導入数確認',
      note: '現在のシェルで使えるように PATH を通し、導入されたコマンド数を確認します。',
      command: pathCmd,
    },
    {
      id: 'gh-auth',
      label: 'Step 5 · GitHub ブラウザ連携（未ログイン時のみ）',
      note: 'プライベートリポジトリの clone/push が必要な場合に、最小権限（repo）でブラウザ認証＋Git連携を行います。',
      command: GH_LOGIN_CMD,
      optional: true,
    },
  ];
}

export interface CompactBundleOptions {
  layout?: BundleLayout;
  verify?: boolean;
  includeGhAuth?: boolean;
  bundleBaseUrl?: string;
}

export function buildCompactBundleCommand(
  opts: InstallCommandOptions,
  compact: CompactBundleOptions = {},
): string {
  const layout: BundleLayout = compact.layout ?? 'legacy';
  const verify = compact.verify ?? true;
  const includeGhAuth = compact.includeGhAuth ?? false;
  const bundleBase = compact.bundleBaseUrl || REPO_BUNDLE_BASE;
  const bundleTier = resolveBundleTier(opts.mode);
  const isCache = opts.downloadTarget === 'cache';

  if (layout === 'home') {
    const bundleName = `${bundleTier}-home-linux-x86_64.tar.gz`;
    const ghPart = includeGhAuth ? ' && agct auth' : '';

    if (isCache) {
      const cleanup = opts.useCache
        ? ''
        : verify
          ? ' && rm -f "$C/$F" "$C/SHA256SUMS.txt"'
          : ' && rm -f "$C/$F"';
      if (verify) {
        return `U=${bundleBase} F=${bundleName} C="$HOME/.cache/agct" T="$HOME/.local/agct" && mkdir -p "$C" "$T" && curl -fsSL "$U/$F" -o "$C/$F" "$U/SHA256SUMS.txt" -o "$C/SHA256SUMS.txt" && awk -v f="$F" '$2==f||$2=="*"f' "$C/SHA256SUMS.txt" | (cd "$C" && sha256sum -c -) && tar -xzf "$C/$F" -C "$T"${cleanup} && export PATH="$T/.local/bin:$PATH"${ghPart}`;
      }
      return `F=${bundleName} C="$HOME/.cache/agct" T="$HOME/.local/agct" && mkdir -p "$C" "$T" && curl -fsSL "${bundleBase}/$F" -o "$C/$F" && tar -xzf "$C/$F" -C "$T"${cleanup} && export PATH="$T/.local/bin:$PATH"${ghPart}`;
    }

    const cleanup = opts.useCache
      ? ''
      : verify
        ? ' && rm -f "$F" SHA256SUMS.txt'
        : ' && rm -f "$F"';
    if (verify) {
      return `U=${bundleBase} F=${bundleName} T="$HOME/.local/agct" && mkdir -p "$T" && curl -fsSL "$U/$F" -o "$F" "$U/SHA256SUMS.txt" -o SHA256SUMS.txt && awk -v f="$F" '$2==f||$2=="*"f' SHA256SUMS.txt | sha256sum -c - && tar -xzf "$F" -C "$T"${cleanup} && export PATH="$T/.local/bin:$PATH"${ghPart}`;
    }
    return `F=${bundleName} T="$HOME/.local/agct" && mkdir -p "$T" && curl -fsSL "${bundleBase}/$F" -o "$F" && tar -xzf "$F" -C "$T"${cleanup} && export PATH="$T/.local/bin:$PATH"${ghPart}`;
  }

  const bundleName = `${bundleTier}-linux-x86_64.tar.gz`;
  const cacheDir = isCache ? '$HOME/.cache/agct' : '.';
  const mkdirTargets = isCache ? '"$B" "$L" "$C"' : '"$B" "$L"';

  const header = verify
    ? `U=${bundleBase} F=${bundleName} B="$HOME/.local/bin" L="$HOME/.local/lib/ai-kit" C="${cacheDir}"`
    : `F=${bundleName} B="$HOME/.local/bin" L="$HOME/.local/lib/ai-kit" C="${cacheDir}"`;

  const downloadPart = verify
    ? `curl -fsSL "$U/$F" -o "$C/$F" "$U/SHA256SUMS.txt" -o "$C/SHA256SUMS.txt" && awk -v f="$F" '$2==f||$2=="*"f' "$C/SHA256SUMS.txt" | (cd "$C" && sha256sum -c -)`
    : `curl -fsSL "${bundleBase}/$F" -o "$C/$F"`;

  const skillMove = opts.withSkill
    ? ' && ([ ! -f "$B/.bundle-meta/SKILL.md" ] || (mkdir -p "$HOME/.agents/skills/cloud-token-tools" && mv "$B/.bundle-meta/SKILL.md" "$HOME/.agents/skills/cloud-token-tools/SKILL.md"))'
    : '';

  const cleanupFiles = opts.useCache
    ? ''
    : verify
      ? ' "$C/$F" "$C/SHA256SUMS.txt"'
      : ' "$C/$F"';

  const ghPart = includeGhAuth ? ` && ${GH_ENSURE_CMD}` : '';

  return `${header} && mkdir -p ${mkdirTargets} && ${downloadPart} && tar -xzf "$C/$F" -C "$B" && ([ ! -d "$B/.bundle-meta/ai_kit" ] || (rm -rf "$L/ai_kit" && mv "$B/.bundle-meta/ai_kit" "$L/"))${skillMove} && rm -rf "$B/.bundle-meta"${cleanupFiles} && export PATH="$B:$PATH"${ghPart}`;
}

export interface UniversalInstallOptions {
  includeGhAuth?: boolean;
  bundleBaseUrl?: string;
}

export function buildUniversalInstallCommand(
  opts: InstallCommandOptions,
  universal: UniversalInstallOptions = {},
): string {
  const includeGhAuth = universal.includeGhAuth ?? false;
  const bundleBase = universal.bundleBaseUrl || REPO_BUNDLE_BASE;
  const bundleTier = resolveBundleTier(opts.mode);
  const cacheDir = opts.downloadTarget === 'cwd' ? '.' : '~/.cache/agct';
  const mkdirTargets = opts.downloadTarget === 'cwd' ? '"$B"' : '"$C" "$B"';

  const skillMove = opts.withSkill
    ? '&&([ ! -f "$M/SKILL.md" ]||(mkdir -p ~/.agents/skills/cloud-token-tools&&mv "$M/SKILL.md" ~/.agents/skills/cloud-token-tools/))'
    : '';

  const installCore = `curl -fsSL "$U/$F" -o "$C/$F"&&printf '%s  %s\\n' "$R" "$C/$F"|sha256sum -c -&&case $F in *-home-*)T=~/.local/agct;mkdir -p "$T"&&tar -xzf "$C/$F" -C "$T"&&B=$T/.local/bin;;*)M=$B/.bundle-meta L=~/.local/lib/ai-kit;tar -xzf "$C/$F" -C "$B"&&([ ! -d "$M/ai_kit" ]||(mkdir -p "$L"&&rm -rf "$L/ai_kit"&&mv "$M/ai_kit" "$L/"))${skillMove}&&rm -rf "$M";;esac&&printf '%s %s\\n' "$R" "$F">"$B/.agct-sha256"`;

  const installOrSkip = opts.force
    ? `{ ${installCore};}`
    : `{ grep -qxF "$R $F" ~/.local/bin/.agct-sha256 2>/dev/null||grep -qxF "$R $F" ~/.local/agct/.local/bin/.agct-sha256 2>/dev/null||{ ${installCore};};}`;

  const cleanup = opts.useCache ? '' : '&&rm -f "$C/$F"';
  const ghPart = includeGhAuth ? `&&${GH_ENSURE_CMD}` : '';

  return `U=${bundleBase} B=~/.local/bin C=${cacheDir} X=-linux-x86_64.tar.gz;mkdir -p ${mkdirTargets}&&S=$(curl -fsSL "$U/SHA256SUMS.txt")&&P=$(printf '%s\\n' "$S"|awk -v h=${bundleTier}-home$X -v l=${bundleTier}$X '{sub(/^\\*/,"",$2)}$2==h{a=$1}$2==l{b=$1}END{print a!=""?a" "h:b!=""?b" "l:""}')&&[ "$P" ]&&R=\${P%% *}&&F=\${P#* }&&${installOrSkip}${cleanup}&&case $F in *-home-*)export PATH=~/.local/agct/.local/bin:$PATH;;*)export PATH="$B:$PATH";;esac${ghPart}`;
}

export type BundleManifestLayout = 'short-home' | 'home' | 'legacy';

export interface PinnedBundleOptions {
  bundleFile: string;
  sha256: string;
  layout: BundleManifestLayout;
  bundleBaseUrl?: string;
  includeGhAuth?: boolean;
}

export const GHCR_IMAGE_BASE = 'ghcr.io/kohama13135/antigravity-cloud-tools';

function validatePinnedInputs(pinned: PinnedBundleOptions): {
  sha: string;
  file: string;
  rawBase: string;
} | null {
  const sha = pinned.sha256.trim().toLowerCase();
  const file = pinned.bundleFile.trim();
  if (!/^[0-9a-f]{64}$/.test(sha)) return null;
  if (!/^[A-Za-z0-9._-]+\.(tar\.gz|tgz)$/.test(file) || file.includes('..')) {
    return null;
  }
  const rawBase = (pinned.bundleBaseUrl || REPO_BUNDLE_BASE).replace(/\/+$/, '');
  if (!/^https:\/\/[A-Za-z0-9._:/-]+$|^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/[A-Za-z0-9._/-]*)?$/.test(rawBase)) {
    return null;
  }
  return { sha, file, rawBase };
}

export function buildPinnedBundleCommand(
  opts: InstallCommandOptions,
  pinned: PinnedBundleOptions,
): string | null {
  const valid = validatePinnedInputs(pinned);
  if (!valid) return null;
  const { sha, file, rawBase } = valid;

  const isCwd = opts.downloadTarget === 'cwd';
  const filePath = isCwd ? `./${file}` : `~/.cache/agct/${file}`;
  const url = `${rawBase}/${file}`;
  const includeGhAuth = pinned.includeGhAuth ?? false;

  if (pinned.layout === 'short-home' || pinned.layout === 'home') {
    const vars = isCwd
      ? `F=${filePath} T=~/.local/agct`
      : `C=~/.cache/agct T=~/.local/agct F="$C/${file}"`;
    const mkdirTargets = isCwd ? '"$T"' : '"$C" "$T"';
    const cleanup = opts.useCache ? '' : ' && rm -f "$F"';
    const aiStudioLink =
      opts.mode === 'ai-studio'
        ? ' && ([ ! -w /usr/local/bin ] || for f in "$T/.local/bin/"*; do [ -x "$f" ] && { [ ! -e "/usr/local/bin/${f##*/}" ] || [ -L "/usr/local/bin/${f##*/}" ]; } && ln -sf "$f" "/usr/local/bin/${f##*/}"; done)'
        : '';
    const ghPart = includeGhAuth ? ` && ${GH_ENSURE_CMD}` : '';
    return `${vars}; mkdir -p ${mkdirTargets} && curl -fsSL ${url} -o "$F" && printf '%s  %s\\n' ${sha} "$F" | sha256sum -c - && tar -xzf "$F" -C "$T"${cleanup}${aiStudioLink} && export PATH="$T/.local/bin:$PATH"${ghPart}`;
  }

  const mkdirTargets = isCwd ? '"$B"' : '~/.cache/agct "$B"';
  const skillMove = opts.withSkill
    ? ' && ([ ! -f "$M/SKILL.md" ] || (mkdir -p ~/.agents/skills/cloud-token-tools && mv "$M/SKILL.md" ~/.agents/skills/cloud-token-tools/))'
    : '';
  const cleanup = opts.useCache ? ' && rm -rf "$M"' : ' && rm -rf "$M" "$F"';
  const ghPart = includeGhAuth ? ` && ${GH_ENSURE_CMD}` : '';
  return `B=~/.local/bin F=${filePath} L=~/.local/lib/ai-kit M="$B/.bundle-meta"; mkdir -p ${mkdirTargets} && curl -fsSL ${url} -o "$F" && printf '%s  %s\\n' ${sha} "$F" | sha256sum -c - && tar -xzf "$F" -C "$B" && ([ ! -d "$M/ai_kit" ] || (mkdir -p "$L" && rm -rf "$L/ai_kit" && mv "$M/ai_kit" "$L/"))${skillMove}${cleanup} && export PATH="$B:$PATH"${ghPart}`;
}

export function buildPinnedBundleSteps(
  opts: InstallCommandOptions,
  pinned: PinnedBundleOptions,
): InstallStep[] | null {
  const valid = validatePinnedInputs(pinned);
  if (!valid) return null;
  const { sha, file, rawBase } = valid;

  const isCwd = opts.downloadTarget === 'cwd';
  const archivePath = isCwd ? `./${file}` : `$HOME/.cache/agct/${file}`;
  const url = `${rawBase}/${file}`;

  const downloadCmd = isCwd
    ? `curl -fsSL ${url} -o "${archivePath}"`
    : `mkdir -p "$HOME/.cache/agct" && curl -fsSL ${url} -o "${archivePath}"`;

  const verifyCmd = `printf '%s  %s\\n' "${sha}" "${archivePath}" | sha256sum -c -`;

  const isHome = pinned.layout === 'short-home' || pinned.layout === 'home';
  const skillMove = opts.withSkill
    ? ' && ([ ! -f "$HOME/.local/bin/.bundle-meta/SKILL.md" ] || (mkdir -p "$HOME/.agents/skills/cloud-token-tools" && mv "$HOME/.local/bin/.bundle-meta/SKILL.md" "$HOME/.agents/skills/cloud-token-tools/SKILL.md"))'
    : '';
  const extractCmd = isHome
    ? `mkdir -p "$HOME/.local/agct" && tar -xzf "${archivePath}" -C "$HOME/.local/agct"`
    : `mkdir -p "$HOME/.local/bin" "$HOME/.local/lib/ai-kit" && tar -xzf "${archivePath}" -C "$HOME/.local/bin" && ([ ! -d "$HOME/.local/bin/.bundle-meta/ai_kit" ] || (rm -rf "$HOME/.local/lib/ai-kit/ai_kit" && mv "$HOME/.local/bin/.bundle-meta/ai_kit" "$HOME/.local/lib/ai-kit/ai_kit"))${skillMove} && rm -rf "$HOME/.local/bin/.bundle-meta"`;

  const cleanupSuffix = opts.useCache ? '' : ` && rm -f "${archivePath}"`;
  const pathCmd = isHome
    ? `export PATH="$HOME/.local/agct/.local/bin:$PATH"${cleanupSuffix}`
    : `export PATH="$HOME/.local/bin:$PATH"${cleanupSuffix}`;

  return [
    {
      id: 'download',
      label: 'Step 1 · ダウンロードのみ（curl）',
      note: `${file} を取得するだけです（展開・認証・削除は一切含みません）。`,
      command: downloadCmd,
    },
    {
      id: 'verify',
      label: 'Step 2 · SHA256 改ざん検証のみ（読み取り専用）',
      note: '埋め込み済みの64桁ハッシュと完全一致することを確認します。',
      command: verifyCmd,
    },
    {
      id: 'extract',
      label: isHome ? 'Step 3 · 専用フォルダへ展開（~/.local/agct）' : 'Step 3 · 展開＆ ai_kit 配置のみ（tar）',
      note: isHome
        ? 'ホーム直下（~）への展開を避け、~/.local/agct へ安全に展開します。'
        : '~/.local/bin と ~/.local/lib/ai-kit へ展開します。',
      command: extractCmd,
    },
    {
      id: 'path',
      label: opts.useCache ? 'Step 4 · PATH 反映のみ' : 'Step 4 · PATH 反映＆一時アーカイブ削除',
      note: '現在のシェルで使えるように PATH を通します。GitHub 認証はこの下の独立カードから別途実行してください。',
      command: pathCmd,
    },
  ];
}

export function buildDockerRunCommand(opts: Pick<InstallCommandOptions, 'mode'>): string {
  const tier = resolveBundleTier(opts.mode);
  return `docker run --rm -it -v "$PWD":/work -w /work ${GHCR_IMAGE_BASE}:${tier}`;
}

export interface AgctBootstrapOptions {
  includeGhAuth?: boolean;
  verify?: boolean;
  bundleBaseUrl?: string;
}

export function buildAgctBootstrapCommand(
  opts: InstallCommandOptions,
  agctOpts: AgctBootstrapOptions = {},
): string {
  const cleanRef = sanitizeGitRef(opts.ref);
  const urlRef = cleanRef || 'main';
  const tier = resolveBundleTier(opts.mode);
  const includeGhAuth = agctOpts.includeGhAuth ?? !opts.noGhLogin;
  const verify = agctOpts.verify ?? true;
  const sub = includeGhAuth ? 'setup' : 'install';

  const flags: string[] = [tier];
  if (!verify) flags.push('--no-verify');
  if (opts.withSkill) flags.push('--with-skill');
  if (opts.useCache) flags.push('--cache');
  if (opts.force) flags.push('--force');
  if (opts.noRc) flags.push('--no-rc');
  if (agctOpts.bundleBaseUrl) flags.push(`--bundle-base "${agctOpts.bundleBaseUrl}"`);

  return `mkdir -p "$HOME/.local/bin" && curl -fsSL ${REPO_RAW_BASE}/${urlRef}/bin/agct -o "$HOME/.local/bin/agct" && chmod +x "$HOME/.local/bin/agct" && "$HOME/.local/bin/agct" ${sub} ${flags.join(' ')} && export PATH="$HOME/.local/bin:$PATH"`;
}

export function buildSafeStepCommands(
  opts: InstallCommandOptions,
): InstallStep[] {
  const cleanRef = sanitizeGitRef(opts.ref);
  const urlRef = cleanRef || 'main';
  const scriptUrl = `${REPO_RAW_BASE}/${urlRef}/install.sh`;

  const isCache = opts.downloadTarget === 'cache';
  const scriptPath = isCache
    ? '$HOME/.cache/antigravity-cloud-tools/install.sh'
    : './install.sh';
  const downloadCmd = isCache
    ? `mkdir -p "$HOME/.cache/antigravity-cloud-tools" && curl -fsSL ${scriptUrl} -o "${scriptPath}"`
    : `curl -fsSL ${scriptUrl} -o ./install.sh`;

  const preflightCmd = isCache
    ? `ls -lh "${scriptPath}" && mount | grep -E " /tmp " || true`
    : 'ls -lh ./install.sh && mount | grep -E " /tmp " || true';

  const installArgs = buildShellArgs(opts, cleanRef, opts.platform === 'linux');
  const installCmd = `bash "${scriptPath}" ${installArgs.join(' ')}`;

  const steps: InstallStep[] = [
    {
      id: 'download',
      label: 'Step 1 · 取得（/tmp 非依存）',
      note: '改行なしの1行で保存します。ダウンロード先をユーザー領域にして /tmp 制限を回避します。',
      command: downloadCmd,
    },
    {
      id: 'preflight',
      label: 'Step 2 · 事前確認（任意・読み取り専用）',
      note: '取得サイズと /tmp が noexec マウントかを確認できます。',
      command: preflightCmd,
      optional: true,
    },
    {
      id: 'install',
      label: 'Step 3 · ツール導入',
      note:
        opts.platform === 'linux'
          ? '認証処理を分離した --no-gh-login 付きで実行します。'
          : '保存したスクリプトをローカルファイルから直接実行します。',
      command: installCmd,
    },
  ];

  if (opts.platform === 'linux') {
    steps.push({
      id: 'gh-auth',
      label: 'Step 4 · GitHub ブラウザ連携（必要な場合のみ）',
      note: 'プライベートリポジトリの clone/push が必要なときだけ独立して実行します。',
      command: GH_LOGIN_CMD,
      optional: true,
    });
  }

  return steps;
}

export type AiStudioProfile = 'both' | 'web' | 'android';

export const AI_STUDIO_COMMON_TOOLS = [
  'uv', 'rtk', 'rg', 'fd', 'tokei', 'eza', 'sd', 'yq', 'jq', 'xq',
  'difft', 'ast-grep', 'ruff', 'bat', 'delta', 'hyperfine',
  'gh', 'gitleaks', 'betterleaks', 'opengrep', 'trivy', 'actionlint', 'zizmor', 'typos',
  'scc', 'dotenv-linter', 'tombi', 'shfmt', 'shellcheck', 'watchexec',
  'fzf', 'zoxide', 'ouch', 'age', 'sops', 'jwt', 'mkcert', 'step', 'tspin', 'dua',
  'dysk', 'csview', 'erd', 'sad', 'hck', 'jaq',
  'git-absorb', 'xcp', 'jnv', 'rumdl', 'hk',
] as const;

export const AI_STUDIO_WEB_TOOLS = [
  'biome', 'dprint', 'tsc', 'tsx', 'eslint', 'taze', 'serwist', 'xh', 'hurl', 'websocat',
  'grpcurl', 'doggo', 'resvg', 'oxipng', 'pastel', 'htmlq', 'mdq', 'lychee',
  'duckdb', 'mlr', 'fx', 'oha', 'qrtool', 'glow',
] as const;

export const AI_STUDIO_ANDROID_TOOLS = [
  'adb', 'aapt2', 'apksigner', 'bundletool', 'jadx', 'ktlint', 'sqlite3', 'hexyl',
] as const;

export const AI_STUDIO_HOST_PREINSTALLED = {
  web: ['node', 'npm', 'bun', 'yarn', 'tsx', 'firebase', 'playwright-cli', 'ffmpeg', 'python3', 'git'],
  android: ['java', 'javac', 'gradle', 'adb', 'sdkmanager', 'python3', 'git'],
} as const;

export const AI_STUDIO_OPTIONAL_EXTRAS: {
  cmd: string;
  area: 'web' | 'android' | 'common';
  note: string;
}[] = [
  { cmd: 'zstd / aria2c / mise', area: 'common', note: 'バンドル展開・並列DL・ランタイム管理の高速化用（install.sh 未収録）' },
  { cmd: 'knip', area: 'web', note: '未使用ファイル・export・依存関係の検出（プロジェクト devDependencies / npx 推奨）' },
  { cmd: 'vacuum / buf', area: 'web', note: 'OpenAPI Lint・Protobuf/gRPC 検証（必要時のみ別導入）' },
  { cmd: 'svgo / cwebp / avifenc / naga', area: 'web', note: 'SVG/WebP/AVIF 最適化・WebGPU/WGSL シェーダー検証' },
  { cmd: 'detekt / ktfmt / maestro', area: 'android', note: 'Android 16+ (API 36+) Kotlin 静的解析・整形・E2E 検証' },
];

export interface AiStudioCommandOptions {
  profile: AiStudioProfile;
  ref?: string;
  withSkill?: boolean;
  noRc?: boolean;
  noNpm?: boolean;
  jobs?: JobsPreset;
  useLocalScript?: boolean;
}

export function getAiStudioDesiredTools(
  profile: AiStudioProfile,
  opts: { noNpm?: boolean } = {},
): string[] {
  const list: string[] = [...AI_STUDIO_COMMON_TOOLS];
  if (profile === 'web' || profile === 'both') {
    list.push(...AI_STUDIO_WEB_TOOLS);
  }
  if (profile === 'android' || profile === 'both') {
    list.push(...AI_STUDIO_ANDROID_TOOLS);
  }
  return opts.noNpm
    ? list.filter((cmd) => cmd !== 'tsc' && cmd !== 'tsx' && cmd !== 'eslint' && cmd !== 'taze' && cmd !== 'serwist')
    : list;
}

export function buildAiStudioCheckCommand(
  profile: AiStudioProfile,
  opts: { noNpm?: boolean } = {},
): string {
  const desired = getAiStudioDesiredTools(profile, opts).join(' ');
  return `export PATH="$HOME/.local/bin:$PATH"; R=generic; command -v node >/dev/null 2>&1 && R=web; command -v java >/dev/null 2>&1 && (command -v adb >/dev/null 2>&1 || command -v gradle >/dev/null 2>&1) && R=android; M=""; OK=0; for c in ${desired}; do command -v "$c" >/dev/null 2>&1 && OK=$((OK+1)) || M="$M,$c"; done; M="\${M#,}"; echo "CONTAINER=$R PROFILE=${profile} OK=$OK MISSING=$M"`;
}

export function buildAiStudioDiffCommand(opts: AiStudioCommandOptions): string {
  const cleanRef = sanitizeGitRef(opts.ref ?? '');
  const urlRef = cleanRef || 'main';
  const desired = getAiStudioDesiredTools(opts.profile, { noNpm: opts.noNpm }).join(' ');

  const extraFlags: string[] = ['--no-gh-login'];
  if (opts.withSkill) extraFlags.push('--with-skill');
  if (opts.noRc) extraFlags.push('--no-rc');
  if (opts.noNpm) extraFlags.push('--no-npm');
  if (opts.jobs && opts.jobs !== 'auto') extraFlags.push(`--jobs ${opts.jobs}`);
  if (cleanRef) extraFlags.push(`--ref ${cleanRef}`);
  const flagStr = extraFlags.join(' ');

  const installerExpr = opts.useLocalScript
    ? `bash ./install.sh --only "$M" ${flagStr}`
    : `curl -fsSL ${REPO_RAW_BASE}/${urlRef}/install.sh | bash -s -- --only "$M" ${flagStr}`;

  const pathSuffix = opts.noRc ? '' : ' && export PATH="$HOME/.local/bin:$PATH"';

  return `export PATH="$HOME/.local/bin:$PATH"; M=""; for c in ${desired}; do command -v "$c" >/dev/null 2>&1 || M="$M,$c"; done; M="\${M#,}"; [ -z "$M" ] && echo "All desired tools already installed." || { echo "Installing missing: $M"; ${installerExpr}${pathSuffix}; }`;
}

export function buildAiStudioScriptCommand(opts: AiStudioCommandOptions): string {
  const cleanRef = sanitizeGitRef(opts.ref ?? '');
  const args: string[] = [`--profile ${opts.profile}`];
  if (opts.withSkill) args.push('--with-skill');
  if (opts.noRc) args.push('--no-rc');
  if (opts.noNpm) args.push('--no-npm');
  if (opts.jobs && opts.jobs !== 'auto') args.push(`--jobs ${opts.jobs}`);
  if (cleanRef) args.push(`--ref ${cleanRef}`);
  return `bash scripts/ai-studio-setup.sh ${args.join(' ')}`;
}

export function buildAiStudioAllInOneCommand(
  opts: AiStudioCommandOptions & { includeGhAuth?: boolean },
): string {
  const cleanRef = sanitizeGitRef(opts.ref ?? '');
  const urlRef = cleanRef || 'main';
  const ghSuffix = opts.includeGhAuth ? ` && ${GH_LOGIN_CMD}` : '';

  if (opts.useLocalScript) {
    const scriptCmd = buildAiStudioScriptCommand(opts);
    return `${scriptCmd} && export PATH="$HOME/.local/bin:$PATH" && (bash ./install.sh --check | head -n 30)${ghSuffix}`;
  }

  const desired = getAiStudioDesiredTools(opts.profile, { noNpm: opts.noNpm }).join(' ');
  const extraFlags: string[] = ['--no-gh-login'];
  if (opts.withSkill) extraFlags.push('--with-skill');
  if (opts.noRc) extraFlags.push('--no-rc');
  if (opts.noNpm) extraFlags.push('--no-npm');
  if (opts.jobs && opts.jobs !== 'auto') extraFlags.push(`--jobs ${opts.jobs}`);
  if (cleanRef) extraFlags.push(`--ref ${cleanRef}`);
  const flagStr = extraFlags.join(' ');
  const remoteScript = `${REPO_RAW_BASE}/${urlRef}/install.sh`;
  const pathExpr = opts.noRc ? '' : ' && export PATH="$HOME/.local/bin:$PATH"';

  return `export PATH="$HOME/.local/bin:$PATH"; R=generic; command -v node >/dev/null 2>&1 && R=web; command -v java >/dev/null 2>&1 && (command -v adb >/dev/null 2>&1 || command -v gradle >/dev/null 2>&1) && R=android; M=""; OK=0; for c in ${desired}; do command -v "$c" >/dev/null 2>&1 && OK=$((OK+1)) || M="$M,$c"; done; M="\${M#,}"; echo "CONTAINER=$R PROFILE=${opts.profile} OK=$OK MISSING=$M"; if [ -z "$M" ]; then echo "All desired tools already installed."; else curl -fsSL ${remoteScript} | bash -s -- --only "$M" ${flagStr}${pathExpr} && (curl -fsSL ${remoteScript} | bash -s -- --check | head -n 30); fi${ghSuffix}`;
}

export function buildAiStudioSteps(opts: AiStudioCommandOptions): InstallStep[] {
  const checkCmd = buildAiStudioCheckCommand(opts.profile, { noNpm: opts.noNpm });
  const diffCmd = buildAiStudioDiffCommand(opts);
  const scriptCmd = buildAiStudioScriptCommand(opts);
  const cleanRef = sanitizeGitRef(opts.ref ?? '');
  const urlRef = cleanRef || 'main';
  const scriptCheckCmd = `bash scripts/ai-studio-setup.sh --profile ${opts.profile}${opts.noNpm ? ' --no-npm' : ''} --check`;

  return [
    {
      id: 'preflight',
      label: 'Step 1 · コンテナ判定＆差分チェック（読み取り専用）',
      note: 'Web / Android どちらの AI Studio コンテナでも変更を加えず、導入済み数と不足ツール一覧（MISSING=...）を確認します。',
      command: opts.useLocalScript ? scriptCheckCmd : checkCmd,
    },
    {
      id: 'install',
      label: 'Step 2 · 不足ツールのみ差分インストール（推奨・1行）',
      note: 'node / bun / firebase / playwright-cli / tsx / ffmpeg や Android 側の既存ツールをすべて自動スキップし、不足分だけ --only で導入します。',
      command: opts.useLocalScript ? scriptCmd : diffCmd,
    },
    {
      id: 'path',
      label: 'Step 3 · PATH 反映＆確認（任意）',
      note: '別シェルやエージェント実行時に ~/.local/bin を認識させます（--no-rc 指定時は都度実行）。',
      command: `export PATH="$HOME/.local/bin:$PATH" && (${opts.useLocalScript ? 'bash ./install.sh' : `curl -fsSL ${REPO_RAW_BASE}/${urlRef}/install.sh | bash -s --`} --check | head -n 30)`,
      optional: true,
    },
    {
      id: 'gh-auth',
      label: 'Step 4 · GitHub 認証（プライベートリポジトリ操作時のみ・別実行）',
      note: '導入コマンドとは分離して実行すると、厳しい実行ポリシー環境でも安全に通ります。',
      command: GH_LOGIN_CMD,
      optional: true,
    },
  ];
}

export type AiStudioQuickTier = 'ai-studio' | 'core' | 'full';

export interface AiStudioQuickOptions {
  tier?: AiStudioQuickTier;
  verify?: boolean;
  withSkill?: boolean;
  noRc?: boolean;
  noNpm?: boolean;
  ref?: string;
}

export function buildAiStudioQuickCommand(opts: AiStudioQuickOptions = {}): string {
  const tier: AiStudioQuickTier = opts.tier ?? 'ai-studio';
  const cleanRef = sanitizeGitRef(opts.ref ?? '');
  const urlRef = cleanRef || 'main';
  const flags: string[] = [`--${tier}`];
  if (tier === 'ai-studio') {
    if (opts.verify) flags.push('--verify');
  } else if (!opts.verify) {
    flags.push('--fast');
  }
  flags.push('--no-gh-login');
  if (opts.withSkill) flags.push('--with-skill');
  if (opts.noRc) flags.push('--no-rc');
  if (opts.noNpm && tier === 'full') flags.push('--no-npm');
  if (cleanRef) flags.push(`--ref ${cleanRef}`);
  return `curl -fsSL ${REPO_RAW_BASE}/${urlRef}/install.sh | bash -s -- ${flags.join(' ')}`;
}

export function buildAiStudioChatPrompt(command: string): string {
  return [
    'Run this once to install token-efficient CLI tools (idempotent; auto-linked on PATH), then verify with `rg --version`:',
    command,
    'From now on, prefer `rg`, `fd`, `eza`, `tokei`, `git-brief`, `code-outline`, `peek-data`, `fold-log`, and `rtk <cmd>` over dumping large files or verbose build logs.',
  ].join('\n');
}

export function buildAiStudioSystemInstructions(opts: AiStudioQuickOptions = {}): string {
  const cmd = buildAiStudioQuickCommand(opts);
  return [
    '## Token-Efficient CLI Workflow (`antigravity-cloud-tools`)',
    '- **Bootstrap (idempotent)**: Run once per session:',
    `  \`${cmd}\``,
    '- **PATH**: Auto-resolved to a writable PATH directory (`/home/appuser/.local/bin` or `/usr/local/bin` when root); otherwise prefix commands with `export PATH="$HOME/.local/bin:$PATH"`.',
    '- **Never dump large files (>150 lines) or raw build/test logs**:',
    '  - Repo overview: `tokei`, `eza --tree -L 2 --git-ignore`, `git-brief`',
    '  - Search: `fd <pattern>`, `rg -n "<pattern>" <dir>`',
    '  - Code structure before reading: `code-outline <file>` -> read only the needed line range',
    '  - Data / docs: `peek-data <json|jsonl|csv|db>`, `md-toc <md>`, `openapi-peek`, `docx-peek`, `pptx-peek`, `xlsx-peek`, `pdf-toc`',
    '  - Build / test / noisy logs: wrap with `rtk <cmd>` (e.g. `rtk npm run build`, `rtk pytest`) or inspect via `fold-log <logfile>`',
    '  - Semantic diff: `diff-struct <a> <b>`',
  ].join('\n');
}
