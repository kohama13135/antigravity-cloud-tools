import { useMemo, useState } from 'react';
import { Check, Copy, Plus, RotateCcw, Search, Terminal } from 'lucide-react';
import {
  CATEGORY_LABELS,
  CATEGORY_META,
  SELECTIVE_PRESETS,
  TOOL_CATALOG,
  type ToolCategory,
} from '../lib/toolCatalog';

type Platform = 'linux' | 'android' | 'windows';
type InstallMode = 'full' | 'android-dev' | 'core' | 'ai-studio' | 'slim' | 'minimal' | 'only';
type JobsPreset = 'auto' | '4' | '8' | '12';

const JOBS_PRESETS: { id: JobsPreset; label: string }[] = [
  { id: 'auto', label: 'Auto (6–12)' },
  { id: '4', label: '4' },
  { id: '8', label: '8' },
  { id: '12', label: '12' },
];

const OPTIMIZATION_ROWS: {
  path: string;
  mechanism: string;
  timing: string;
  safety: string;
}[] = [
  {
    path: 'Linux x86_64 バンドル',
    mechanism: 'zstd -T0 マルチスレッド展開 · tar --no-same-owner · 単一バッチ mv コミット · SHA256SUMS 参照による 404 回避',
    timing: '初回 / 再実行',
    safety: '1パス SHA256 検証・アトミック展開を維持',
  },
  {
    path: 'Android ARM64 / Termux',
    mechanism: '連想配列パッケージ照合 · 不要な二重 pkg update 排除 · prefix 内 apt-get 直接実行 · 純粋 Bash リンク生成',
    timing: '初回 / 追加',
    safety: 'ネイティブ Bionic パッケージ優先・既存コマンド非上書き',
  },
  {
    path: '個別取得 (--only / --no-bundle / aarch64)',
    mechanism: 'ワーカープール並列制御 (--jobs) · urls.tsv 非同期先行取得＆メモリ索引 · 1往復での主/副パターン同時照合 · 遅延 gh 認証 · ZIP 対象バイナリ抽出',
    timing: '初回 / 部分追加',
    safety: '実行互換性チェック (exit 126/127 検知) を全バイナリで維持',
  },
  {
    path: '再実行 / --force (--cache)',
    mechanism: 'ホストツール探索前の早期冪等スキップ · SHA256 一致時のローカルバンドル即展開 · urls.tsv TTL 再利用',
    timing: '2回目以降',
    safety: 'キャッシュヒット時も毎回 SHA256SUMS 照合・不一致時は自動破棄し再取得',
  },
];

const MODE_INFO: {
  id: InstallMode;
  label: string;
  flag: string;
  size: string;
  useCase: string;
}[] = [
  {
    id: 'full',
    label: 'Full Toolbox',
    flag: '--full',
    size: '80 CLIs (Core + Android + 47 Utilities)',
    useCase: '超軽量常備15種・データ処理・API/DNS・Git保守・ディスク監視・時短・暗号/証明書まで全部入り',
  },
  {
    id: 'android-dev',
    label: 'Android Dev',
    flag: '--android-dev',
    size: 'Core + 15 Android CLIs',
    useCase: '実機デバッグ・Manifest/XML解析・APK/AAB調査・Kotlin lint・ビルド計測',
  },
  {
    id: 'core',
    label: 'Core',
    flag: '--core',
    size: '96.8 MB (.gz) / 74.0 MB (.zst)',
    useCase: '軽量・高速な標準セット（探索・XML/JSONクエリ・構造diff・ASTリファクタ）',
  },
  {
    id: 'ai-studio',
    label: 'AI Studio',
    flag: '--ai-studio',
    size: '14.5 MB (.gz) / 10.7 MB (.zst)',
    useCase: '使い捨てクラウドコンテナ向けの最速ストリーム導入',
  },
  {
    id: 'slim',
    label: 'Slim',
    flag: '--slim',
    size: '14.5 MB (.gz) / 10.7 MB (.zst)',
    useCase: 'SHA256検証付きの軽量リポジトリ探索セット',
  },
  {
    id: 'minimal',
    label: 'Minimal',
    flag: '--minimal',
    size: '26.5 MB (.gz) / 19.8 MB (.zst)',
    useCase: '単一ファイル検査（CSV・JSON・PDF・Word・ログ）',
  },
  {
    id: 'only',
    label: 'Selective',
    flag: '--only',
    size: 'Custom list',
    useCase: 'カタログやプリセットから必要なツールだけを個別指定して導入',
  },
];

interface InstallBuilderProps {
  initialPlatform?: Platform;
  initialMode?: InstallMode;
}

export function InstallBuilder({
  initialPlatform = 'linux',
  initialMode = 'full',
}: InstallBuilderProps) {
  const [platform, setPlatform] = useState<Platform>(initialPlatform);
  const [mode, setMode] = useState<InstallMode>(initialMode);
  const [selectedTools, setSelectedTools] = useState<string[]>([
    'fzf', 'zoxide', 'watchexec', 'tldr', 'ouch', 'xh', 'dust', 'lazygit', 'age',
  ]);
  const [categoryFilter, setCategoryFilter] = useState<'all' | ToolCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyNewFilter, setOnlyNewFilter] = useState(false);

  const [ref, setRef] = useState('');
  const [withSkill, setWithSkill] = useState(false);
  const [fast, setFast] = useState(false);
  const [verify, setVerify] = useState(false);
  const [noBundle, setNoBundle] = useState(false);
  const [noPkg, setNoPkg] = useState(false);
  const [noLink, setNoLink] = useState(false);
  const [force, setForce] = useState(false);
  const [noRc, setNoRc] = useState(false);
  const [noGhLogin, setNoGhLogin] = useState(false);
  const [jobs, setJobs] = useState<JobsPreset>('auto');
  const [useCache, setUseCache] = useState(false);
  const [copied, setCopied] = useState(false);

  const newToolCount = useMemo(
    () => TOOL_CATALOG.filter((t) => t.isNew).length,
    [],
  );

  const filteredTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return TOOL_CATALOG.filter((t) => {
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (onlyNewFilter && !t.isNew) return false;
      if (!q) return true;
      return (
        t.cmd.toLowerCase().includes(q) ||
        t.purpose.toLowerCase().includes(q) ||
        CATEGORY_LABELS[t.category].toLowerCase().includes(q) ||
        t.linuxSource.toLowerCase().includes(q) ||
        t.androidSource.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, searchQuery, onlyNewFilter]);

  const command = useMemo(() => {
    const rawRef = ref.trim();
    const isSafeRef =
      rawRef !== '' && /^[A-Za-z0-9._/-]+$/.test(rawRef) && !rawRef.includes('..');
    const cleanRef = isSafeRef ? rawRef : '';
    if (platform === 'windows') {
      const refUrl = cleanRef || 'main';
      if (!withSkill && !cleanRef) {
        return 'irm https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.ps1 | iex';
      }
      const flags = [withSkill ? '-WithSkill' : '', cleanRef ? `-Ref "${cleanRef}"` : '']
        .filter(Boolean)
        .join(' ');
      return `& ([scriptblock]::Create((irm https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/${refUrl}/install.ps1))) ${flags}`.trim();
    }

    const args: string[] = [];
    if (mode === 'only') {
      args.push(`--only ${selectedTools.length ? selectedTools.join(',') : 'fzf,ouch,xh,dust'}`);
    } else {
      args.push(`--${mode}`);
    }
    if (platform === 'linux') {
      if (mode === 'ai-studio' && verify) args.push('--verify');
      if (mode !== 'ai-studio' && fast) args.push('--fast');
      if (noBundle) args.push('--no-bundle');
      if (noGhLogin) args.push('--no-gh-login');
    } else if (platform === 'android') {
      if (noPkg) args.push('--no-pkg');
      if (noLink) args.push('--no-link');
    }
    if (force) args.push('--force');
    if (noRc) args.push('--no-rc');
    if (useCache) args.push('--cache');
    if (jobs !== 'auto') args.push(`--jobs ${jobs}`);
    if (withSkill) args.push('--with-skill');
    if (cleanRef) args.push(`--ref ${cleanRef}`);

    const urlRef = cleanRef || 'main';
    return `curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/${urlRef}/install.sh | bash -s -- ${args.join(' ')}`;
  }, [platform, mode, selectedTools, ref, withSkill, fast, verify, noBundle, noGhLogin, noPkg, noLink, force, noRc, jobs, useCache]);

  const toggleTool = (tool: string, switchToOnly = false) => {
    setSelectedTools((prev) =>
      prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool],
    );
    if (switchToOnly && mode !== 'only') {
      setMode('only');
    }
  };

  const applyPreset = (tools: string[]) => {
    setSelectedTools(tools);
    setMode('only');
  };

  const resetCatalogFilters = () => {
    setCategoryFilter('all');
    setSearchQuery('');
    setOnlyNewFilter(false);
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      <div className="border border-slate-200 bg-white rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Install Command Builder</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              <code className="font-mono text-slate-700">--core</code> は軽量のまま維持しつつ、<code className="font-mono text-slate-700">--full</code> に6分野・{newToolCount}種の静的CLIツールを追加（合計 <span className="font-mono tabular-nums text-slate-700">{TOOL_CATALOG.length}</span> 種）。Linux・Android ARM64 (Termux) で並列一括導入できます。
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setPlatform('linux')}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                platform === 'linux'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Linux x86_64
            </button>
            <button
              type="button"
              onClick={() => {
                setPlatform('android');
                if (mode === 'ai-studio') setMode('full');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                platform === 'android'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Android ARM64
            </button>
            <button
              type="button"
              onClick={() => setPlatform('windows')}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                platform === 'windows'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Windows PowerShell
            </button>
          </div>
        </div>

        {(platform === 'linux' || platform === 'android') && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {MODE_INFO.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                    mode === m.id
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {m.label} ({m.flag})
                </button>
              ))}
            </div>

            {mode === 'only' && (
              <div className="space-y-3 pt-1 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <span className="text-xs font-medium text-slate-600">
                    分野別プリセット（選択中: <span className="font-mono tabular-nums text-slate-900">{selectedTools.length}</span> 件）
                  </span>
                  {selectedTools.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedTools([])}
                      className="text-xs text-slate-500 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
                    >
                      選択をクリア
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {SELECTIVE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyPreset(preset.tools)}
                      className="px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                {selectedTools.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedTools.map((cmd) => (
                      <button
                        key={cmd}
                        type="button"
                        onClick={() => toggleTool(cmd)}
                        title="クリックで選択解除"
                        className="px-2 py-0.5 text-xs font-mono bg-slate-900 text-white rounded hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
                      >
                        {cmd} ×
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-700">
              {platform === 'linux' && (
                <>
                  {mode === 'ai-studio' ? (
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={verify}
                        onChange={(e) => setVerify(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span>Enforce SHA256 check (--verify)</span>
                    </label>
                  ) : (
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={fast}
                        onChange={(e) => setFast(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span>Stream without SHA256 buffering (--fast)</span>
                    </label>
                  )}
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noBundle}
                      onChange={(e) => setNoBundle(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Individual downloads (--no-bundle)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noGhLogin}
                      onChange={(e) => setNoGhLogin(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Skip GitHub browser login (--no-gh-login)</span>
                  </label>
                </>
              )}
              {platform === 'android' && (
                <>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noPkg}
                      onChange={(e) => setNoPkg(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Skip pkg installs (--no-pkg)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noLink}
                      onChange={(e) => setNoLink(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Skip $PREFIX/bin links (--no-link)</span>
                  </label>
                </>
              )}
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={force}
                  onChange={(e) => setForce(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Reinstall existing (--force)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={noRc}
                  onChange={(e) => setNoRc(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Skip shell profile edits (--no-rc)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useCache}
                  onChange={(e) => setUseCache(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Reuse SHA256-verified cache (--cache)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={withSkill}
                  onChange={(e) => setWithSkill(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Include agent skill (--with-skill)</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <span className="font-medium text-slate-700 whitespace-nowrap">
                並列ワーカー数 (<code className="font-mono text-slate-800">--jobs</code>)
              </span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                {JOBS_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setJobs(preset.id)}
                    className={`px-2.5 py-1 text-xs font-medium font-mono tabular-nums rounded whitespace-nowrap shrink-0 transition-colors ${
                      jobs === preset.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <span className="text-slate-500">
                個別取得・フォールバック時の同時接続上限を制御し、429リトライやI/O競合を防ぎます。
              </span>
            </div>
            {platform === 'android' && (
              <p className="text-xs text-slate-500 leading-relaxed">
                Android ARM64 (Termux / antigravity-android) では公式リポジトリ収録ツール（<code className="font-mono text-slate-700">miller</code>・<code className="font-mono text-slate-700">ouch</code>・<code className="font-mono text-slate-700">xh</code>・<code className="font-mono text-slate-700">lazygit</code>・<code className="font-mono text-slate-700">gitleaks</code>・<code className="font-mono text-slate-700">dust</code>・<code className="font-mono text-slate-700">bottom</code>・<code className="font-mono text-slate-700">fzf</code>・<code className="font-mono text-slate-700">zoxide</code>・<code className="font-mono text-slate-700">watchexec</code>・<code className="font-mono text-slate-700">tealdeer</code>・<code className="font-mono text-slate-700">age</code>・<code className="font-mono text-slate-700">sops</code>・<code className="font-mono text-slate-700">android-tools</code> 等）を1バッチの <code className="font-mono text-slate-700">pkg</code> で導入しつつ、非収録の静的バイナリ（<code className="font-mono text-slate-700">fx</code>・<code className="font-mono text-slate-700">websocat</code>・<code className="font-mono text-slate-700">step</code>・<code className="font-mono text-slate-700">mkcert</code>・<code className="font-mono text-slate-700">xq</code> 等）を同時並列取得して <code className="font-mono text-slate-700">$PREFIX/bin</code> に自動リンクします。
              </p>
            )}
          </div>
        )}

        {platform === 'windows' && (
          <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={withSkill}
              onChange={(e) => setWithSkill(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Include agent skill (-WithSkill)</span>
          </label>
        )}

        <div className="max-w-xs">
          <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="git-ref">
            Pin branch or release tag (optional)
          </label>
          <input
            id="git-ref"
            type="text"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            placeholder="e.g. v0.1.0"
            className="w-full px-3 py-1.5 text-sm font-mono border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
          />
        </div>

        <div className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
              {platform === 'windows' ? 'powershell' : 'bash'}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy command'}
            </button>
          </div>
          <pre className="p-4 text-xs leading-relaxed font-mono overflow-x-auto">{command}</pre>
        </div>
      </div>

      {/* Unified Searchable Tool Catalog */}
      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                インストール対象CLIツール一覧
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                行の「選択」をクリックすると自動的に <code className="font-mono text-slate-700">--only</code> のワンライナーへ反映されます。
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={onlyNewFilter}
                  onChange={(e) => setOnlyNewFilter(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>追加ツール {newToolCount} 種のみ</span>
              </label>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="font-mono tabular-nums">
                表示: {filteredTools.length} / {TOOL_CATALOG.length}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
              {CATEGORY_META.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    categoryFilter === cat.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="コマンド名・用途で検索..."
                aria-label="ツール検索"
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
              />
            </div>
          </div>
        </div>

        {filteredTools.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-3">
            <p className="text-sm text-slate-600">
              条件に一致するツールが見つかりませんでした。
            </p>
            <button
              type="button"
              onClick={resetCatalogFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              フィルタをリセット
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="px-5 py-2.5">コマンド</th>
                  <th className="px-4 py-2.5">ティア / 分野</th>
                  <th className="px-4 py-2.5">主な用途（いつ効くか）</th>
                  <th className="px-4 py-2.5">導入元（Linux / Android）</th>
                  <th className="px-5 py-2.5 text-right">個別選択</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTools.map((t) => {
                  const selected = selectedTools.includes(t.cmd);
                  return (
                    <tr key={t.cmd} className="hover:bg-slate-50/70">
                      <td className="px-5 py-2.5 whitespace-nowrap">
                        <span className="font-mono text-xs font-semibold text-teal-800">{t.cmd}</span>
                        {t.isNew && (
                          <span className="ml-1.5 text-[11px] font-medium text-teal-700">New</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                        <span className="font-mono text-slate-800">--{t.tier}</span>
                        <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                        <span>{CATEGORY_LABELS[t.category]}</span>
                        {t.sizeHint && (
                          <>
                            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-slate-500">{t.sizeHint}</span>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-700">{t.purpose}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                        <span>{t.linuxSource}</span>
                        <span className="mx-1.5 text-slate-300" aria-hidden="true">/</span>
                        <span>{t.androidSource}</span>
                      </td>
                      <td className="px-5 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleTool(t.cmd, true)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                            selected && mode === 'only'
                              ? 'bg-teal-700 text-white border-teal-700'
                              : selected
                                ? 'bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900'
                          }`}
                        >
                          {selected ? (
                            <>
                              <Check className="w-3 h-3" aria-hidden="true" />
                              選択中
                            </>
                          ) : (
                            <>
                              <Plus className="w-3 h-3" aria-hidden="true" />
                              追加
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modes Table */}
      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Install Modes & Scope</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="px-5 py-2.5">Mode</th>
                <th className="px-5 py-2.5">Flag</th>
                <th className="px-5 py-2.5">Bundle / Scope</th>
                <th className="px-5 py-2.5">Best For</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {MODE_INFO.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-medium text-slate-900 whitespace-nowrap">{m.label}</td>
                  <td className="px-5 py-3 font-mono text-xs text-teal-700 whitespace-nowrap">{m.flag}</td>
                  <td className="px-5 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">{m.size}</td>
                  <td className="px-5 py-3 text-xs text-slate-600">{m.useCase}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Speed & Safety Architecture Reference */}
      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            高速化メカニズムと安全性（インストール内容不変）
          </h3>
          <span className="text-xs text-slate-500">
            デフォルトで全経路最適化が有効 · SHA256検証と実行互換性チェックを維持
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="px-5 py-2.5 whitespace-nowrap">対象経路</th>
                <th className="px-4 py-2.5">主な高速化メカニズム</th>
                <th className="px-4 py-2.5 whitespace-nowrap">効く場面</th>
                <th className="px-5 py-2.5">安全性・内容の保証</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {OPTIMIZATION_ROWS.map((row) => (
                <tr key={row.path} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-medium text-slate-900 whitespace-nowrap">{row.path}</td>
                  <td className="px-4 py-3 text-xs text-slate-700 leading-relaxed">{row.mechanism}</td>
                  <td className="px-4 py-3 text-xs font-mono text-slate-600 whitespace-nowrap">{row.timing}</td>
                  <td className="px-5 py-3 text-xs text-slate-600">{row.safety}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
