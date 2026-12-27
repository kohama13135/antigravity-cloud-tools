import { useMemo, useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';
import {
  AI_STUDIO_ANDROID_TOOLS,
  AI_STUDIO_COMMON_TOOLS,
  AI_STUDIO_HOST_PREINSTALLED,
  AI_STUDIO_OPTIONAL_EXTRAS,
  AI_STUDIO_WEB_TOOLS,
  buildAiStudioAllInOneCommand,
  buildAiStudioChatPrompt,
  buildAiStudioQuickCommand,
  buildAiStudioSteps,
  buildAiStudioSystemInstructions,
  getAiStudioDesiredTools,
  type AiStudioProfile,
  type AiStudioQuickTier,
  type JobsPreset,
} from '../lib/installCommands';
import { copyTextToClipboard } from '../lib/clipboard';

const PROFILES: { id: AiStudioProfile; label: string; desc: string }[] = [
  {
    id: 'both',
    label: 'Web + Android 共通',
    desc: '最新 Web と Android 16+ (API 36+) の両方に必要なツールから不足分だけを導入',
  },
  {
    id: 'web',
    label: 'Web アプリ特化',
    desc: 'Biome / TS / API・DNS / SVG・PNG / データ処理など Web・PWA 向け差分のみ',
  },
  {
    id: 'android',
    label: 'Android 16+ 特化',
    desc: 'adb / aapt2 / apksigner / bundletool / jadx / ktlint / sqlite3 / hexyl など軽量差分のみ',
  },
];

const JOBS_OPTIONS: { id: JobsPreset; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: '4', label: '4' },
  { id: '8', label: '8' },
  { id: '12', label: '12' },
];

export function AiStudioGuide() {
  const [quickTier, setQuickTier] = useState<AiStudioQuickTier>('ai-studio');
  const [quickFormat, setQuickFormat] = useState<'prompt' | 'shell' | 'system'>('prompt');
  const [profile, setProfile] = useState<AiStudioProfile>('both');
  const [useLocalScript, setUseLocalScript] = useState(false);
  const [withSkill, setWithSkill] = useState(false);
  const [noRc, setNoRc] = useState(false);
  const [noNpm, setNoNpm] = useState(false);
  const [includeGhAuth, setIncludeGhAuth] = useState(false);
  const [jobs, setJobs] = useState<JobsPreset>('auto');
  const [ref, setRef] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const quickShellCmd = useMemo(
    () =>
      buildAiStudioQuickCommand({
        tier: quickTier,
        withSkill,
        noRc,
        noNpm,
        ref,
      }),
    [quickTier, withSkill, noRc, noNpm, ref],
  );

  const quickDisplayed = useMemo(() => {
    if (quickFormat === 'shell') return quickShellCmd;
    if (quickFormat === 'system') {
      return buildAiStudioSystemInstructions({
        tier: quickTier,
        withSkill,
        noRc,
        noNpm,
        ref,
      });
    }
    return buildAiStudioChatPrompt(quickShellCmd);
  }, [quickFormat, quickShellCmd, quickTier, withSkill, noRc, noNpm, ref]);

  const desiredTools = useMemo(
    () => getAiStudioDesiredTools(profile, { noNpm }),
    [profile, noNpm],
  );

  const allInOneCommand = useMemo(
    () =>
      buildAiStudioAllInOneCommand({
        profile,
        useLocalScript,
        withSkill,
        noRc,
        noNpm,
        includeGhAuth,
        jobs,
        ref,
      }),
    [profile, useLocalScript, withSkill, noRc, noNpm, includeGhAuth, jobs, ref],
  );

  const steps = useMemo(
    () =>
      buildAiStudioSteps({
        profile,
        useLocalScript,
        withSkill,
        noRc,
        noNpm,
        jobs,
        ref,
      }),
    [profile, useLocalScript, withSkill, noRc, noNpm, jobs, ref],
  );

  const handleCopy = async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1800);
  };

  return (
    <div className="space-y-4 pt-1 border-t border-slate-100">
      <div className="pt-2 space-y-1">
        <p className="text-xs text-slate-600 leading-relaxed">
          Google AI Studio Build のコンテナ（Web Node.js 22 / Android）では{' '}
          <code className="font-mono text-slate-800">.devcontainer/</code> や{' '}
          <code className="font-mono text-slate-800">export PATH</code> がコマンド間で引き継がれません。
          <code className="font-mono text-slate-800">install.sh</code> を使うことで{' '}
          <code className="font-mono text-slate-800">/home/appuser/.local/bin</code> や{' '}
          <code className="font-mono text-slate-800">/usr/local/bin</code> に自動配置され、どのアプリ環境でも1回の貼り付けでそのまま利用できます。
        </p>
      </div>

      {/* Quick Bootstrap Card (works in ANY AI Studio Build app) */}
      <div className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden ring-1 ring-teal-500/40">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-teal-300">
              <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>最速ブートストラップ（任意の AI Studio アプリ向け・推奨）</span>
            </span>
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-800 rounded">
              {[
                { id: 'ai-studio' as const, label: 'Slim (14.5MB)' },
                { id: 'core' as const, label: 'Core' },
                { id: 'full' as const, label: 'Full' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setQuickTier(t.id)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    quickTier === t.id
                      ? 'bg-slate-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-800 rounded">
              {[
                { id: 'prompt' as const, label: 'チャット貼付用' },
                { id: 'shell' as const, label: 'シェル1行' },
                { id: 'system' as const, label: 'System Instructions' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setQuickFormat(f.id)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    quickFormat === f.id
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => handleCopy('ais-quick', quickDisplayed)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium text-white bg-teal-700 hover:bg-teal-600 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedId === 'ais-quick' ? (
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {copiedId === 'ais-quick' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
        <pre className="px-4 py-3.5 text-xs leading-relaxed font-mono whitespace-pre-wrap break-words select-all">
          {quickDisplayed}
        </pre>
        <div className="px-4 py-2 bg-slate-950/60 border-t border-slate-800 text-[11px] text-slate-400">
          {quickFormat === 'prompt'
            ? 'AI Studio Build のチャット欄にそのまま貼り付けて送信できます。コマンド実行指示と CLI 活用ルールを含むため誤解釈されません。'
            : quickFormat === 'system'
              ? 'AI Studio Build の System Instructions 欄にそのまま保存できます（毎セッション冪等に導入・PATH 自動解決）。'
              : '固定 SHA256 切れや export PATH 消失が起きない 1 行コマンドです。'}
        </div>
      </div>

      {/* Diff Install Section Heading */}
      <div className="pt-2 border-t border-slate-100">
        <p className="text-xs font-semibold text-slate-800">
          詳細：Web / Android 16+ 向け不足ツール差分インストール（--only）
        </p>
      </div>

      {/* Profile Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Google AI Studio プロファイル選択">
          {PROFILES.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setProfile(p.id)}
              aria-pressed={profile === p.id}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                profile === p.id
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-600">
          対象候補: {desiredTools.length} ツール
        </span>
      </div>

      <p className="text-xs text-slate-500">
        {PROFILES.find((p) => p.id === profile)?.desc}
      </p>

      {/* Options */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={useLocalScript}
            onChange={(e) => setUseLocalScript(e.target.checked)}
            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>同期済みリポジトリ内のスクリプトを使用（このリポジトリ内のみ）</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={noNpm}
            onChange={(e) => setNoNpm(e.target.checked)}
            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>npm系を除外 (--no-npm)</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={noRc}
            onChange={(e) => setNoRc(e.target.checked)}
            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>shell rc 非編集 (--no-rc)</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={withSkill}
            onChange={(e) => setWithSkill(e.target.checked)}
            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>agent skill 同梱 (--with-skill)</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={includeGhAuth}
            onChange={(e) => setIncludeGhAuth(e.target.checked)}
            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <span>GitHub 認証も含める（任意・対話あり）</span>
        </label>
        <div className="inline-flex items-center gap-1.5">
          <span className="text-slate-600">並列:</span>
          <select
            aria-label="Google AI Studio 並列ワーカー数"
            value={jobs}
            onChange={(e) => setJobs(e.target.value as JobsPreset)}
            className="px-2 py-1 border border-slate-200 rounded bg-white font-mono text-xs"
          >
            {JOBS_OPTIONS.map((j) => (
              <option key={j.id} value={j.id}>
                {j.label}
              </option>
            ))}
          </select>
        </div>
        {!useLocalScript && (
          <label className="inline-flex items-center gap-1.5">
            <span className="text-slate-600">ref:</span>
            <input
              type="text"
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              placeholder="main"
              className="w-24 px-2 py-1 border border-slate-200 rounded bg-white font-mono text-xs"
            />
          </label>
        )}
      </div>

      {/* Primary All-in-One Copy-Once Command */}
      <div className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden ring-1 ring-teal-500/40">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-teal-300">
            <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>一括セットアップ（1回コピペで完了）</span>
          </span>
          <button
            type="button"
            onClick={() => handleCopy('ais-all-in-one', allInOneCommand)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium text-white bg-teal-700 hover:bg-teal-600 transition-colors whitespace-nowrap shrink-0"
          >
            {copiedId === 'ais-all-in-one' ? (
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {copiedId === 'ais-all-in-one' ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre className="px-4 py-3.5 text-xs leading-relaxed font-mono whitespace-pre-wrap break-all select-all">
          {allInOneCommand}
        </pre>
        <div className="px-4 py-2 bg-slate-950/60 border-t border-slate-800 text-[11px] text-slate-400">
          コンテナ判定 → 既存ツールの自動スキップ → 不足分だけ導入 → PATH 反映＆確認までを1回で実行します。
          {includeGhAuth
            ? ' 最後に GitHub 認証（ブラウザ OAuth）も続けて開きます。'
            : ' プライベートリポジトリ操作時の GitHub 認証は上部のチェックまたは下の個別コマンドから実行できます。'}
        </div>
      </div>

      {/* Collapsible Individual Step Commands */}
      <details className="group border border-slate-200 rounded-md bg-slate-50/70">
        <summary className="cursor-pointer select-none px-4 py-2.5 text-xs font-medium text-slate-700 hover:text-slate-900">
          個別に実行したい場合（チェックのみ / 差分導入のみ / GitHub 認証）
        </summary>
        <div className="space-y-3 px-3 pb-3 pt-1">
          {steps.map((step) => (
            <div
              key={step.id}
              className="rounded-lg bg-slate-900 text-slate-100 overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-800 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
                  <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{step.label}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(`ais-${step.id}`, step.command)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedId === `ais-${step.id}` ? (
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {copiedId === `ais-${step.id}` ? 'Copied' : 'Copy'}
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
        </div>
      </details>

      {/* Host vs Diff Summary Table */}
      <div className="border border-slate-200 rounded-md overflow-hidden bg-white">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800">
          標準搭載（自動スキップ）と差分対象の内訳
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <tbody className="divide-y divide-slate-100">
              <tr>
                <th className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap align-top">
                  Web コンテナ標準搭載（実測）
                </th>
                <td className="px-4 py-2.5 font-mono text-slate-600 leading-relaxed">
                  {AI_STUDIO_HOST_PREINSTALLED.web.join(', ')}
                </td>
              </tr>
              <tr>
                <th className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap align-top">
                  Android コンテナ想定（既存判定）
                </th>
                <td className="px-4 py-2.5 font-mono text-slate-600 leading-relaxed">
                  {AI_STUDIO_HOST_PREINSTALLED.android.join(', ')}
                </td>
              </tr>
              <tr>
                <th className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap align-top">
                  共通コア差分（{AI_STUDIO_COMMON_TOOLS.length}）
                </th>
                <td className="px-4 py-2.5 font-mono text-slate-700 leading-relaxed">
                  {AI_STUDIO_COMMON_TOOLS.join(', ')}
                </td>
              </tr>
              {(profile === 'web' || profile === 'both') && (
                <tr>
                  <th className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap align-top">
                    Web 特化差分（{AI_STUDIO_WEB_TOOLS.length}）
                  </th>
                  <td className="px-4 py-2.5 font-mono text-teal-800 leading-relaxed">
                    {AI_STUDIO_WEB_TOOLS.join(', ')}
                  </td>
                </tr>
              )}
              {(profile === 'android' || profile === 'both') && (
                <tr>
                  <th className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap align-top">
                    Android 16+ 差分（{AI_STUDIO_ANDROID_TOOLS.length}）
                  </th>
                  <td className="px-4 py-2.5 font-mono text-teal-800 leading-relaxed">
                    {AI_STUDIO_ANDROID_TOOLS.join(', ')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Optional Modern Extras outside install.sh */}
      <div className="border border-slate-200 rounded-md overflow-hidden bg-white">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800">
          さらに効率化する追加候補（install.sh 未収録・必要時のみ別導入）
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <tbody className="divide-y divide-slate-100">
              {AI_STUDIO_OPTIONAL_EXTRAS.map((item) => (
                <tr key={item.cmd}>
                  <td className="px-4 py-2 font-mono font-medium text-slate-800 whitespace-nowrap">
                    {item.cmd}
                  </td>
                  <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{item.area}</td>
                  <td className="px-4 py-2 text-slate-600">{item.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
