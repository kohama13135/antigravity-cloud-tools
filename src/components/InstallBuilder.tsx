import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Plus, RefreshCw, RotateCcw, Search, Terminal } from 'lucide-react';
import {
  CATEGORY_LABELS,
  CATEGORY_META,
  SELECTIVE_PRESETS,
  TOOL_CATALOG,
  type ToolCategory,
} from '../lib/toolCatalog';
import {
  buildAgctBootstrapCommand,
  buildAiStudioChatPrompt,
  buildAiStudioQuickCommand,
  buildBundleDirectSteps,
  buildCompactBundleCommand,
  buildDockerRunCommand,
  buildOneLinerCommand,
  buildPinnedBundleCommand,
  buildPinnedBundleSteps,
  buildSafeStepCommands,
  buildUniversalInstallCommand,
  STANDALONE_GH_AUTH_COMMANDS,
  type BundleLayout,
  type BundleManifestLayout,
  type DeliveryMode,
  type DownloadTarget,
  type InstallMode,
  type InstallPlatform as Platform,
  type JobsPreset,
} from '../lib/installCommands';
import { copyTextToClipboard } from '../lib/clipboard';
import { AiStudioGuide } from './AiStudioGuide';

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
    size: '105 CLIs（Core + Android + 追加 72 種）',
    useCase: '超軽量常備24種・biome/rumdl/hk/opengrep/betterleaks/trivy/tombi/taze/serwist・API/DNS・Git保守・監視・暗号まで全部入り',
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
  const [builderTab, setBuilderTab] = useState<Platform | 'ai-studio'>(initialPlatform);
  const [mode, setMode] = useState<InstallMode>(initialMode);
  const [selectedTools, setSelectedTools] = useState<string[]>([
    'fzf', 'zoxide', 'watchexec', 'tldr', 'ouch', 'xh', 'dua', 'lazygit', 'age',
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
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('universal');
  const [downloadTarget, setDownloadTarget] = useState<DownloadTarget>('cache');
  const [bundleLayout, setBundleLayout] = useState<BundleLayout>('legacy');
  const [compactVerify, setCompactVerify] = useState(true);
  const [compactGhAuth, setCompactGhAuth] = useState(false);
  const [showAdvancedModes, setShowAdvancedModes] = useState(false);
  const [showContainerMode, setShowContainerMode] = useState(false);
  const [showFallbackSteps, setShowFallbackSteps] = useState(false);
  const [showStepBreakdown, setShowStepBreakdown] = useState(false);
  const [preferPinned, setPreferPinned] = useState(true);
  const [aiStudioFormat, setAiStudioFormat] = useState<'prompt' | 'shell' | 'tar'>('prompt');
  const [selectedAuthMethod, setSelectedAuthMethod] = useState<'agctAuth' | 'ghWebLogin' | 'agctTokenFile'>('agctAuth');
  const [manifestRefreshTick, setManifestRefreshTick] = useState(0);
  const [manifestState, setManifestState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'error';
    tier: string;
    bundleFile: string;
    bundleBase: string;
    layout: BundleManifestLayout;
    sha256: string;
    error?: string;
  }>({
    status: 'idle',
    tier: '',
    bundleFile: '',
    bundleBase: '',
    layout: 'legacy',
    sha256: '',
  });
  const [copied, setCopied] = useState(false);
  const [copiedStep, setCopiedStep] = useState<string | null>(null);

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

  const cmdOptions = useMemo(
    () => ({
      platform,
      mode,
      selectedTools,
      ref,
      withSkill,
      fast,
      verify,
      noBundle,
      noGhLogin,
      noPkg,
      noLink,
      force,
      noRc,
      jobs,
      useCache,
      downloadTarget,
    }),
    [
      platform,
      mode,
      selectedTools,
      ref,
      withSkill,
      fast,
      verify,
      noBundle,
      noGhLogin,
      noPkg,
      noLink,
      force,
      noRc,
      jobs,
      useCache,
      downloadTarget,
    ],
  );

  const effectiveDeliveryMode: DeliveryMode =
    platform !== 'linux' &&
    (deliveryMode === 'universal' ||
      deliveryMode === 'bundle-direct' ||
      deliveryMode === 'agct')
      ? 'safe-steps'
      : deliveryMode;
  const universalCommand = useMemo(
    () => buildUniversalInstallCommand(cmdOptions, { includeGhAuth: false }),
    [cmdOptions],
  );
  const manifestTier = mode === 'ai-studio' ? 'slim' : mode === 'only' ? 'full' : mode;
  useEffect(() => {
    if (platform !== 'linux' || effectiveDeliveryMode !== 'universal') return;
    const ctrl = new AbortController();
    setManifestState((prev) => ({ ...prev, status: 'loading', error: undefined }));
    const qs = `tier=${encodeURIComponent(manifestTier)}${manifestRefreshTick > 0 ? '&refresh=1' : ''}`;
    fetch(`/api/bundle-manifest?${qs}`, { signal: ctrl.signal })
      .then(async (res) => {
        const data = (await res.json()) as {
          ok?: boolean;
          tier?: string;
          bundleFile?: string;
          bundleBase?: string;
          layout?: BundleManifestLayout;
          sha256?: string;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.sha256 || !data.bundleFile || !data.layout) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setManifestState({
          status: 'ready',
          tier: data.tier || manifestTier,
          bundleFile: data.bundleFile,
          bundleBase: data.bundleBase || '',
          layout: data.layout,
          sha256: data.sha256,
        });
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setManifestState({
          status: 'error',
          tier: manifestTier,
          bundleFile: '',
          bundleBase: '',
          layout: 'legacy',
          sha256: '',
          error: err instanceof Error ? err.message : 'Lookup failed',
        });
      });
    return () => ctrl.abort();
  }, [platform, effectiveDeliveryMode, manifestTier, manifestRefreshTick]);

  const pinnedCommand = useMemo(() => {
    if (manifestState.status !== 'ready' || manifestState.tier !== manifestTier) {
      return null;
    }
    return buildPinnedBundleCommand(cmdOptions, {
      bundleFile: manifestState.bundleFile,
      sha256: manifestState.sha256,
      layout: manifestState.layout,
      bundleBaseUrl: manifestState.bundleBase || undefined,
      includeGhAuth: false,
    });
  }, [cmdOptions, manifestState, manifestTier]);

  const fallbackAtomicSteps = useMemo(() => {
    if (manifestState.status === 'ready' && manifestState.tier === manifestTier) {
      const steps = buildPinnedBundleSteps(cmdOptions, {
        bundleFile: manifestState.bundleFile,
        sha256: manifestState.sha256,
        layout: manifestState.layout,
        bundleBaseUrl: manifestState.bundleBase || undefined,
      });
      if (steps) return steps;
    }
    return buildBundleDirectSteps(cmdOptions, { layout: 'home' }).filter((s) => s.id !== 'gh-auth');
  }, [cmdOptions, manifestState, manifestTier]);

  const showingPinned = preferPinned && Boolean(pinnedCommand);
  const displayedUniversalCommand = showingPinned && pinnedCommand ? pinnedCommand : universalCommand;
  const aiStudioShellCommand = useMemo(
    () =>
      buildAiStudioQuickCommand({
        tier: 'ai-studio',
        verify,
        withSkill,
        noRc,
        ref,
      }),
    [verify, withSkill, noRc, ref],
  );
  const aiStudioDisplayedText = useMemo(() => {
    if (aiStudioFormat === 'tar') return displayedUniversalCommand;
    if (aiStudioFormat === 'shell') return aiStudioShellCommand;
    return buildAiStudioChatPrompt(aiStudioShellCommand);
  }, [aiStudioFormat, aiStudioShellCommand, displayedUniversalCommand]);
  const authCommand = STANDALONE_GH_AUTH_COMMANDS[selectedAuthMethod];
  const dockerRunCommand = useMemo(() => buildDockerRunCommand({ mode }), [mode]);
  const devcontainerSnippet = useMemo(
    () =>
      `{"name":"antigravity-cloud-tools (${manifestTier})","image":"ghcr.io/kohama13135/antigravity-cloud-tools:${manifestTier}","remoteUser":"root","postStartCommand":"agct doctor"}`,
    [manifestTier],
  );
  const command = useMemo(() => buildOneLinerCommand(cmdOptions), [cmdOptions]);
  const safeSteps = useMemo(() => buildSafeStepCommands(cmdOptions), [cmdOptions]);
  const bundleDirectSteps = useMemo(
    () => buildBundleDirectSteps(cmdOptions, { layout: bundleLayout }),
    [cmdOptions, bundleLayout],
  );
  const compactBundleCommand = useMemo(
    () =>
      buildCompactBundleCommand(cmdOptions, {
        layout: bundleLayout,
        verify: compactVerify,
        includeGhAuth: compactGhAuth,
      }),
    [cmdOptions, bundleLayout, compactVerify, compactGhAuth],
  );
  const agctBootstrapCommand = useMemo(
    () =>
      buildAgctBootstrapCommand(cmdOptions, {
        verify: compactVerify,
        includeGhAuth: compactGhAuth,
      }),
    [cmdOptions, compactVerify, compactGhAuth],
  );
  const activeSteps =
    effectiveDeliveryMode === 'bundle-direct' ? bundleDirectSteps : safeSteps;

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
    const ok = await copyTextToClipboard(command);
    if (!ok) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleCopyStep = async (stepId: string, stepCommand: string) => {
    const ok = await copyTextToClipboard(stepCommand);
    if (!ok) return;
    setCopiedStep(stepId);
    setTimeout(() => {
      setCopiedStep((cur) => (cur === stepId ? null : cur));
    }, 1800);
  };

  return (
    <div className="space-y-6">
      <div className="border border-slate-200 bg-white rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Install Command Builder</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              <code className="font-mono text-slate-700">--core</code> は軽量のまま維持しつつ、<code className="font-mono text-slate-700">--full</code> に6分野・{newToolCount}種の静的CLIツールを追加（合計 <span className="font-mono tabular-nums text-slate-700">{TOOL_CATALOG.length}</span> 種）。Linux x86_64 ではスクリプト不要の <code className="font-mono text-slate-700">tar</code> 直接展開＋任意の GitHub ブラウザ連携に対応します。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md max-w-full">
            <button
              type="button"
              onClick={() => {
                setBuilderTab('linux');
                setPlatform('linux');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                builderTab === 'linux'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Linux x86_64
            </button>
            <button
              type="button"
              onClick={() => {
                setBuilderTab('ai-studio');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                builderTab === 'ai-studio'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Google AI Studio
            </button>
            <button
              type="button"
              onClick={() => {
                setBuilderTab('android');
                setPlatform('android');
                if (mode === 'ai-studio') setMode('full');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                builderTab === 'android'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Android ARM64
            </button>
            <button
              type="button"
              onClick={() => {
                setBuilderTab('windows');
                setPlatform('windows');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                builderTab === 'windows'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Windows PowerShell
            </button>
          </div>
        </div>

        {builderTab === 'ai-studio' && <AiStudioGuide />}

        {builderTab !== 'ai-studio' && (platform === 'linux' || platform === 'android') && (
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

            {(platform !== 'linux' ||
              effectiveDeliveryMode !== 'universal' ||
              showAdvancedModes) && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-700">
              {platform === 'linux' &&
                effectiveDeliveryMode !== 'universal' &&
                effectiveDeliveryMode !== 'bundle-direct' &&
                effectiveDeliveryMode !== 'agct' && (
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
              {effectiveDeliveryMode !== 'bundle-direct' && (
                <>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={force}
                      onChange={(e) => setForce(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Reinstall existing (--force)</span>
                  </label>
                  {effectiveDeliveryMode !== 'universal' && (
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={noRc}
                        onChange={(e) => setNoRc(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span>Skip shell profile edits (--no-rc)</span>
                    </label>
                  )}
                </>
              )}
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useCache}
                  onChange={(e) => setUseCache(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>
                  {effectiveDeliveryMode === 'universal' ||
                  effectiveDeliveryMode === 'bundle-direct'
                    ? 'Keep downloaded archive'
                    : 'Reuse SHA256-verified cache (--cache)'}
                </span>
              </label>
              {!(effectiveDeliveryMode === 'bundle-direct' && bundleLayout === 'home') && (
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={withSkill}
                    onChange={(e) => setWithSkill(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>Include agent skill (--with-skill)</span>
                </label>
              )}
            </div>
            )}

            {effectiveDeliveryMode !== 'universal' &&
              effectiveDeliveryMode !== 'bundle-direct' &&
              effectiveDeliveryMode !== 'agct' && (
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
            )}
            {platform === 'android' && (
              <p className="text-xs text-slate-500 leading-relaxed">
                Android ARM64 (Termux / antigravity-android) では公式リポジトリ収録ツール（<code className="font-mono text-slate-700">miller</code>・<code className="font-mono text-slate-700">ouch</code>・<code className="font-mono text-slate-700">xh</code>・<code className="font-mono text-slate-700">lazygit</code>・<code className="font-mono text-slate-700">gitleaks</code>・<code className="font-mono text-slate-700">bottom</code>・<code className="font-mono text-slate-700">fzf</code>・<code className="font-mono text-slate-700">zoxide</code>・<code className="font-mono text-slate-700">watchexec</code>・<code className="font-mono text-slate-700">tealdeer</code>・<code className="font-mono text-slate-700">age</code>・<code className="font-mono text-slate-700">sops</code>・<code className="font-mono text-slate-700">android-tools</code> 等）を1バッチの <code className="font-mono text-slate-700">pkg</code> で導入しつつ、非収録の静的バイナリ（<code className="font-mono text-slate-700">fx</code>・<code className="font-mono text-slate-700">websocat</code>・<code className="font-mono text-slate-700">step</code>・<code className="font-mono text-slate-700">mkcert</code>・<code className="font-mono text-slate-700">xq</code> 等）を同時並列取得して <code className="font-mono text-slate-700">$PREFIX/bin</code> に自動リンクします。
              </p>
            )}
          </div>
        )}

        {builderTab !== 'ai-studio' && platform === 'windows' && (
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

        {builderTab !== 'ai-studio' &&
          (platform !== 'linux' ||
            effectiveDeliveryMode !== 'universal' ||
            showAdvancedModes) && (
        <div className="flex flex-wrap items-end justify-between gap-4">
          {effectiveDeliveryMode !== 'universal' &&
          effectiveDeliveryMode !== 'bundle-direct' ? (
            <div className="max-w-xs w-full sm:w-auto">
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
          ) : (
            <p className="text-xs text-slate-500">
              バンドル取得元: <code className="font-mono text-slate-700">bundles-latest</code>（新旧バンドル自動判定・最新時スキップ）
            </p>
          )}

          {platform !== 'windows' && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
                {platform === 'linux' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setDeliveryMode('universal')}
                      className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                        effectiveDeliveryMode === 'universal'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      これ1本で完結（推奨）
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeliveryMode('agct')}
                      className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                        effectiveDeliveryMode === 'agct'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      agct直接取得
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeliveryMode('bundle-direct')}
                      className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                        effectiveDeliveryMode === 'bundle-direct'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      手動バンドル指定
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setDeliveryMode('safe-steps')}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    effectiveDeliveryMode === 'safe-steps'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  安全ステップ形式
                </button>
                <button
                  type="button"
                  onClick={() => setDeliveryMode('oneliner')}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    effectiveDeliveryMode === 'oneliner'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  install.sh ワンライナー
                </button>
              </div>

              {(effectiveDeliveryMode === 'universal' ||
                effectiveDeliveryMode === 'bundle-direct' ||
                effectiveDeliveryMode === 'safe-steps') && (
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                  <button
                    type="button"
                    onClick={() => setDownloadTarget('cache')}
                    className={`px-2.5 py-1.5 text-xs font-mono rounded whitespace-nowrap shrink-0 transition-colors ${
                      downloadTarget === 'cache'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    ~/.cache
                  </button>
                  <button
                    type="button"
                    onClick={() => setDownloadTarget('cwd')}
                    className={`px-2.5 py-1.5 text-xs font-mono rounded whitespace-nowrap shrink-0 transition-colors ${
                      downloadTarget === 'cwd'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {effectiveDeliveryMode === 'safe-steps' ? './install.sh' : './'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        )}

        {builderTab === 'ai-studio' ? null : platform === 'linux' && effectiveDeliveryMode === 'universal' ? (
          <div className="space-y-3">
            {/* Card A: AI Studio-optimized card when mode === 'ai-studio', else policy-safe shortest 1-liner */}
            {mode === 'ai-studio' ? (
              <div className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden ring-1 ring-teal-500/40">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-teal-300 font-medium">
                    <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {aiStudioFormat === 'prompt'
                        ? '① Google AI Studio チャット貼付用（推奨・そのままペースト）'
                        : aiStudioFormat === 'shell'
                          ? `① Google AI Studio シェル1行（${aiStudioShellCommand.length}文字 · PATH自動維持）`
                          : `① tar直接展開フォールバック（${displayedUniversalCommand.length}文字 · /usr/local/bin 自動リンク付き）`}
                    </span>
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-800 rounded">
                      {[
                        { id: 'prompt' as const, label: 'チャット貼付用' },
                        { id: 'shell' as const, label: 'シェル1行' },
                        { id: 'tar' as const, label: 'tar直接展開' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setAiStudioFormat(opt.id)}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                            aiStudioFormat === opt.id
                              ? 'bg-teal-700 text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyStep('universal', aiStudioDisplayedText)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium text-white bg-teal-700 hover:bg-teal-600 transition-colors whitespace-nowrap shrink-0"
                    >
                      {copiedStep === 'universal' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedStep === 'universal'
                        ? 'Copied'
                        : aiStudioFormat === 'prompt'
                          ? 'Copy プロンプト'
                          : 'Copy 導入1行'}
                    </button>
                  </div>
                </div>
                <pre className="px-4 py-3 text-xs leading-relaxed font-mono whitespace-pre-wrap break-all select-all">
                  {aiStudioDisplayedText}
                </pre>
                <div className="px-4 py-2 bg-slate-950/60 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>
                    {aiStudioFormat === 'tar'
                      ? 'curl | bash が制限される環境向け。/usr/local/bin へ自動リンクするため AI Studio の次回コマンドでも PATH が消えません。'
                      : 'install.sh --ai-studio が /home/appuser/.local/bin や /usr/local/bin へ自動配置するため、毎回の export PATH や固定SHA256切れを防ぎます。'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setBuilderTab('ai-studio')}
                    className="text-teal-300 hover:text-teal-200 font-medium whitespace-nowrap shrink-0"
                  >
                    Google AI Studio 専用ガイド（Web/Android差分・System Instructions） →
                  </button>
                </div>
              </div>
            ) : (
            <div className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden ring-1 ring-teal-500/40">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 text-xs">
                <span className="inline-flex items-center gap-1.5 text-teal-300 font-medium">
                  <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {showingPinned
                      ? `① ツール導入（認証抜き・最短 ${displayedUniversalCommand.length}文字 · SHA256固定）`
                      : `① ツール導入（認証抜き・${displayedUniversalCommand.length}文字 · 自動判定）`}
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {pinnedCommand && (
                    <button
                      type="button"
                      onClick={() => setPreferPinned((v) => !v)}
                      className="px-2 py-0.5 text-[11px] font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      {preferPinned ? '自動判定版に切替' : '最短ハッシュ固定版へ'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setManifestRefreshTick((n) => n + 1)}
                    disabled={manifestState.status === 'loading'}
                    title="最新の SHA256 ハッシュを再取得"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-300 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 rounded transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${manifestState.status === 'loading' ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{manifestState.status === 'loading' ? '取得中' : 'SHA更新'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyStep('universal', displayedUniversalCommand)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium text-white bg-teal-700 hover:bg-teal-600 transition-colors whitespace-nowrap shrink-0"
                  >
                    {copiedStep === 'universal' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedStep === 'universal' ? 'Copied' : 'Copy 導入1行'}
                  </button>
                </div>
              </div>
              <pre className="px-4 py-3 text-xs leading-relaxed font-mono whitespace-pre-wrap break-all select-all">
                {displayedUniversalCommand}
              </pre>
              <div className="px-4 py-2 bg-slate-950/60 border-t border-slate-800 text-[11px] text-slate-400">
                {showingPinned
                  ? `取得元: ${manifestState.bundleFile}（sha256: ${manifestState.sha256.slice(0, 12)}…）→ 展開先: ~/.local/agct。認証・env -u・ヒアストリング（<<<）を完全分離し、標準パイプ＋SHA256検証のみで導入します。`
                  : '展開先: ~/.local/agct（新旧自動判定）。認証・env -u・ヒアストリング（<<<）を含まないため厳格な実行ポリシーを通過しやすい構成です。'}
              </div>
            </div>
            )}

            {/* Card B: Policy-safe atomic step breakdown toggle */}
            <div className="border border-slate-200 bg-white rounded-md overflow-hidden">
              <button
                type="button"
                aria-expanded={showFallbackSteps}
                onClick={() => setShowFallbackSteps((v) => !v)}
                className="w-full flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs hover:bg-slate-50 transition-colors"
              >
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  {showFallbackSteps ? (
                    <ChevronUp className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  )}
                  <span>1行で弾かれた場合のステップ分割（1コマンド1役割・全{fallbackAtomicSteps.length}ステップ）</span>
                </span>
                <span className="text-[11px] text-slate-500">
                  {showFallbackSteps ? '閉じる' : '開いて切り分け'}
                </span>
              </button>
              {showFallbackSteps && (
                <div className="px-3.5 pb-3.5 pt-1 space-y-2 border-t border-slate-100 bg-slate-50/70">
                  <p className="text-[11px] text-slate-600">
                    ダウンロード・検証・展開・後片付けを単一コマンドに分けてあるため、どの操作が拒否されたかすぐ特定できます。
                  </p>
                  {fallbackAtomicSteps.map((step) => (
                    <div key={step.id} className="rounded bg-slate-900 text-slate-100 overflow-hidden">
                      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800 text-[11px]">
                        <span className="font-medium text-slate-200 min-w-0">{step.label}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyStep(`fb-${step.id}`, step.command)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors whitespace-nowrap shrink-0"
                        >
                          {copiedStep === `fb-${step.id}` ? (
                            <Check className="w-3 h-3 text-teal-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedStep === `fb-${step.id}` ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <pre className="px-3 py-2 text-xs font-mono whitespace-pre-wrap break-all select-all">{step.command}</pre>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Card C: Completely separate optional GitHub auth card */}
            <div className="border border-slate-200 bg-slate-50 rounded-md p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-slate-900">
                    ② GitHub 認証（任意・導入とは必ず別実行）
                  </span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    プライベートリポジトリの clone/push が必要なときだけ、ツール導入のあとに単独で実行します。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-200/70 rounded">
                  {[
                    { id: 'agctAuth' as const, label: 'agct auth（推奨）' },
                    { id: 'ghWebLogin' as const, label: 'gh 単体ログイン' },
                    { id: 'agctTokenFile' as const, label: 'PAT ファイル' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedAuthMethod(opt.id)}
                      className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                        selectedAuthMethod === opt.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-start justify-between gap-3 bg-slate-900 text-slate-100 rounded px-3 py-2 text-xs font-mono">
                <span className="flex-1 min-w-0 break-all select-all">{authCommand}</span>
                <button
                  type="button"
                  onClick={() => handleCopyStep('separate-gh-auth', authCommand)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-sans font-medium whitespace-nowrap shrink-0"
                >
                  {copiedStep === 'separate-gh-auth' ? (
                    <Check className="w-3 h-3 text-teal-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {copiedStep === 'separate-gh-auth' ? 'Copied' : 'Copy 認証'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  aria-expanded={showContainerMode}
                  onClick={() => setShowContainerMode((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-800 hover:text-teal-950 transition-colors"
                >
                  {showContainerMode ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>コマンド0文字で使う（GHCRイメージ / Dev Container）</span>
                </button>
                <button
                  type="button"
                  aria-expanded={showAdvancedModes}
                  onClick={() => setShowAdvancedModes((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
                >
                  {showAdvancedModes ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{showAdvancedModes ? '詳細オプションを閉じる' : '詳細オプション・別方式'}</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <span>導入後:</span>
                {['agct update', 'agct doctor'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => handleCopyStep(`u-${c}`, c)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 hover:bg-slate-200 rounded font-mono text-slate-700 transition-colors"
                  >
                    {c}
                    {copiedStep === `u-${c}` && <Check className="w-3 h-3 text-teal-700" />}
                  </button>
                ))}
              </div>
            </div>

            {showContainerMode && (
              <div className="border border-slate-200 bg-slate-50 rounded-md p-3.5 space-y-2.5">
                <p className="text-xs text-slate-600 leading-relaxed">
                  GitHub Actions で事前ビルドしたコンテナイメージを使えば、起動した瞬間から全ツール・<code className="font-mono text-slate-800">agct</code>・<code className="font-mono text-slate-800">PATH</code> が揃います（<code className="font-mono text-slate-800">main</code> 反映後に公開）。
                </p>
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3 bg-slate-900 text-slate-100 rounded px-3 py-2 text-xs font-mono">
                    <span className="flex-1 min-w-0 break-all select-all">{dockerRunCommand}</span>
                    <button
                      type="button"
                      onClick={() => handleCopyStep('docker-run', dockerRunCommand)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-sans whitespace-nowrap shrink-0"
                    >
                      {copiedStep === 'docker-run' ? <Check className="w-3 h-3 text-teal-400" /> : <Copy className="w-3 h-3" />}
                      {copiedStep === 'docker-run' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="flex items-start justify-between gap-3 bg-slate-900 text-slate-100 rounded px-3 py-2 text-xs font-mono">
                    <span className="flex-1 min-w-0 break-all select-all">{devcontainerSnippet}</span>
                    <button
                      type="button"
                      onClick={() => handleCopyStep('devcontainer', devcontainerSnippet)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-sans whitespace-nowrap shrink-0"
                    >
                      {copiedStep === 'devcontainer' ? <Check className="w-3 h-3 text-teal-400" /> : <Copy className="w-3 h-3" />}
                      {copiedStep === 'devcontainer' ? 'Copied' : 'devcontainer.json'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : platform === 'linux' && effectiveDeliveryMode === 'agct' ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              <code className="font-mono text-slate-800">bash install.sh</code> を使わず、Python標準ライブラリのみで動く管理CLI <code className="font-mono text-slate-800">agct</code> を1回だけ落として、SHA256検証・Home/現行バンドル自動判定・PATH永続化・GitHub認証まで全自動で完了します（2回目以降はSHA256一致で即スキップ）。
            </p>
            <div className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden ring-1 ring-teal-500/40">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-800 text-xs">
                <span className="inline-flex items-center gap-1.5 text-teal-300 font-medium">
                  <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>agct 全自動セットアップ（1行・自動フォールバック）</span>
                </span>
                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={compactVerify}
                      onChange={(e) => setCompactVerify(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-teal-600 focus:ring-teal-500"
                    />
                    <span>SHA256検証</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={compactGhAuth}
                      onChange={(e) => setCompactGhAuth(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-teal-600 focus:ring-teal-500"
                    />
                    <span>GitHub連携も含める</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => handleCopyStep('agct-bootstrap', agctBootstrapCommand)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-white bg-teal-700 hover:bg-teal-600 transition-colors whitespace-nowrap shrink-0"
                  >
                    {copiedStep === 'agct-bootstrap' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedStep === 'agct-bootstrap' ? 'Copied' : 'Copy 1-line'}
                  </button>
                </div>
              </div>
              <pre className="px-4 py-3 text-xs leading-relaxed font-mono whitespace-pre-wrap break-all select-all">
                {agctBootstrapCommand}
              </pre>
              <div className="px-4 py-1.5 bg-slate-950/60 border-t border-slate-800 text-[11px] text-slate-400">
                main へ反映後に利用可能。厳格なポリシーで Python スクリプト実行も拒否される環境では左の「tar直接展開（推奨）」を使ってください。
              </div>
            </div>

            <div className="border border-slate-200 bg-slate-50 rounded-md p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700">導入後の日常コマンド:</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'cmd-update', label: '高速更新', cmd: 'agct update' },
                  { id: 'cmd-auth', label: 'GitHub連携', cmd: 'agct auth' },
                  { id: 'cmd-doctor', label: '環境診断', cmd: 'agct doctor' },
                  { id: 'cmd-logout', label: '認証解除', cmd: 'agct auth --logout' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleCopyStep(item.id, item.cmd)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 hover:border-slate-300 rounded font-mono text-slate-800 transition-colors whitespace-nowrap shrink-0"
                    title={`${item.label} をコピー`}
                  >
                    <span>{item.cmd}</span>
                    {copiedStep === item.id ? (
                      <Check className="w-3 h-3 text-teal-700" />
                    ) : (
                      <Copy className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : platform !== 'windows' &&
        (effectiveDeliveryMode === 'bundle-direct' ||
          effectiveDeliveryMode === 'safe-steps') ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              {effectiveDeliveryMode === 'bundle-direct' ? (
                <>
                  <code className="font-mono text-slate-800">install.sh</code> を一切実行せず、事前ビルド済みアーカイブを <code className="font-mono text-slate-800">curl</code> + <code className="font-mono text-slate-800">sha256sum</code> + <code className="font-mono text-slate-800">tar</code> のみで導入します（Gemini Task Linux の実行ポリシー通過を確認済み）。
                  {mode === 'only' && (
                    <> <span className="text-slate-700 font-medium">※ Selective (--only) は <code className="font-mono">full</code> バンドルを使用します。</span></>
                  )}
                  {mode === 'ai-studio' && (
                    <> <span className="text-slate-700 font-medium">※ AI Studio (--ai-studio) は <code className="font-mono">slim</code> バンドルを使用します。</span></>
                  )}
                </>
              ) : (
                <>
                  改行消失によるコマンド連結（<code className="font-mono text-slate-800">--fullexport</code>・<code className="font-mono text-slate-800">/tmp/install.shbash</code> 等）や <code className="font-mono text-slate-800">/tmp</code> 実行制限を避けるため、各ステップを改行なしの1行ずつ個別コピーできます。
                </>
              )}
            </p>
            {effectiveDeliveryMode === 'bundle-direct' && (
              <div className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden ring-1 ring-teal-500/40">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-800 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-teal-300 font-medium">
                    <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>これ1行で完了（最短・推奨）</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-800 rounded">
                      <button
                        type="button"
                        onClick={() => setBundleLayout('legacy')}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                          bundleLayout === 'legacy'
                            ? 'bg-slate-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        現行バンドル（今すぐ動作）
                      </button>
                      <button
                        type="button"
                        onClick={() => setBundleLayout('home')}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                          bundleLayout === 'home'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Home直展開（最短・agct同梱）
                      </button>
                    </div>
                    <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-800 rounded">
                      <button
                        type="button"
                        onClick={() => setCompactVerify(true)}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                          compactVerify
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        SHA256検証付き
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompactVerify(false)}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                          !compactVerify
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        検証なし最短
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={compactGhAuth}
                        onChange={(e) => setCompactGhAuth(e.target.checked)}
                        className="rounded border-slate-600 bg-slate-800 text-teal-600 focus:ring-teal-500"
                      />
                      <span>{bundleLayout === 'home' ? 'agct auth も実行' : 'GitHub認証も含める'}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => handleCopyStep('compact-bundle', compactBundleCommand)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-white bg-teal-700 hover:bg-teal-600 transition-colors whitespace-nowrap shrink-0"
                    >
                      {copiedStep === 'compact-bundle' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedStep === 'compact-bundle' ? 'Copied' : 'Copy 1-line'}
                    </button>
                  </div>
                </div>
                <pre className="px-4 py-3 text-xs leading-relaxed font-mono whitespace-pre-wrap break-all select-all">
                  {compactBundleCommand}
                </pre>
                <div className="px-4 py-1.5 bg-slate-950/60 border-t border-slate-800 text-[11px] text-slate-400">
                  {bundleLayout === 'home'
                    ? 'mkdir -p ~/.local/agct && tar -xzf ... -C ~/.local/agct だけで安全に展開されます（~ 直下展開ブロックを回避）。'
                    : '現行 bundles-latest でそのまま動作します。展開後に一時ファイルと .bundle-meta を自動削除します（Keep downloaded archive 有効時は保持）。'}
                </div>
              </div>
            )}

            {effectiveDeliveryMode === 'bundle-direct' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowStepBreakdown((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
                >
                  {showStepBreakdown ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {showStepBreakdown
                      ? 'ステップ別の詳細を閉じる'
                      : `1ステップずつ確認・実行する（全${activeSteps.length}ステップ）`}
                  </span>
                </button>
                {bundleLayout === 'home' && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    <span>導入後:</span>
                    {['agct update', 'agct auth', 'agct doctor'].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => handleCopyStep(`quick-${c}`, c)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 hover:bg-slate-200 rounded font-mono text-slate-700 transition-colors"
                      >
                        {c}
                        {copiedStep === `quick-${c}` && <Check className="w-3 h-3 text-teal-700" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {(effectiveDeliveryMode !== 'bundle-direct' || showStepBreakdown) &&
              activeSteps.map((step) => (
                <div
                  key={step.id}
                  className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-800 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium">
                      <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{step.label}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyStep(step.id, step.command)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      {copiedStep === step.id ? (
                        <Check className="w-3.5 h-3.5 text-teal-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedStep === step.id ? 'Copied' : 'Copy 1-line'}
                    </button>
                  </div>
                  <pre className="px-4 py-3 text-xs leading-relaxed font-mono whitespace-pre-wrap break-all select-all">
                    {step.command}
                  </pre>
                  <div className="px-4 py-1.5 bg-slate-950/60 border-t border-slate-800 text-[11px] text-slate-400">
                    {step.note}
                  </div>
                </div>
              ))}

            {effectiveDeliveryMode === 'safe-steps' && (
              <div className="border border-slate-200 bg-slate-50 rounded-md p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    ダウンロードは成功したがインストールで拒否される場合の切り分け
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {platform === 'linux' && (
                      <button
                        type="button"
                        onClick={() => setDeliveryMode('bundle-direct')}
                        className="px-2 py-1 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded whitespace-nowrap shrink-0 transition-colors"
                      >
                        tar直接展開へ切替（推奨）
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setMode('core')}
                      className="px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded whitespace-nowrap shrink-0 transition-colors"
                    >
                      --core で試す
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('slim')}
                      className="px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded whitespace-nowrap shrink-0 transition-colors"
                    >
                      --slim で試す
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoBundle(true)}
                      className="px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded whitespace-nowrap shrink-0 transition-colors"
                    >
                      --no-bundle をオン
                    </button>
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-2 text-xs text-slate-600 leading-relaxed">
                  <div>
                    <span className="font-medium text-slate-800">1. /tmp 制限 (noexec)</span>：Step 1 で <code className="font-mono text-slate-800">~/.cache</code> や <code className="font-mono text-slate-800">./install.sh</code> を使い、最新版 <code className="font-mono text-slate-800">install.sh</code> が内部作業領域も <code className="font-mono text-slate-800">BIN_DIR</code> と同一FSへ退避します。
                  </div>
                  <div>
                    <span className="font-medium text-slate-800">2. 実行ポリシー拒否</span>：<code className="font-mono text-slate-800">bash install.sh</code> 自体が拒否される環境では、上の「tar直接展開（推奨）」へ切り替えるとスクリプト実行を回避できます。
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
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
            <pre className="p-4 text-xs leading-relaxed font-mono whitespace-pre-wrap break-all select-all">{command}</pre>
          </div>
        )}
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
