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
export type DeliveryMode = 'safe-steps' | 'oneliner';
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
  noLink: boolean;
  force: boolean;
  noRc: boolean;
  jobs: JobsPreset;
  useCache: boolean;
  downloadTarget: DownloadTarget;
}

export interface InstallStep {
  id: 'download' | 'preflight' | 'install' | 'gh-auth';
  label: string;
  note: string;
  command: string;
  optional?: boolean;
}

const REPO_RAW_BASE =
  'https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools';

export function sanitizeGitRef(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/^[A-Za-z0-9._/-]+$/.test(trimmed) || trimmed.includes('..')) {
    return '';
  }
  return trimmed;
}

function buildShellArgs(
  opts: InstallCommandOptions,
  cleanRef: string,
  forceNoGhLogin: boolean,
): string[] {
  const args: string[] = [];
  if (opts.mode === 'only') {
    const tools = opts.selectedTools.length
      ? opts.selectedTools.join(',')
      : 'fzf,ouch,xh,dust';
    args.push(`--only ${tools}`);
  } else {
    args.push(`--${opts.mode}`);
  }
  if (opts.platform === 'linux') {
    if (opts.mode === 'ai-studio' && opts.verify) args.push('--verify');
    if (opts.mode !== 'ai-studio' && opts.fast) args.push('--fast');
    if (opts.noBundle) args.push('--no-bundle');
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
  return `curl -fsSL ${REPO_RAW_BASE}/${urlRef}/install.sh | bash -s -- ${args.join(' ')}`;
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
      command:
        'gh auth login --hostname github.com --git-protocol https --scopes repo --web && gh auth setup-git',
      optional: true,
    });
  }

  return steps;
}
