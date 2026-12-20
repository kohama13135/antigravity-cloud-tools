import { useMemo, useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';

type Platform = 'linux' | 'android' | 'windows';
type InstallMode = 'ai-studio' | 'minimal' | 'slim' | 'core' | 'full' | 'only';

const MODE_INFO: {
  id: InstallMode;
  label: string;
  flag: string;
  size: string;
  binaries: string;
  useCase: string;
}[] = [
  {
    id: 'ai-studio',
    label: 'AI Studio',
    flag: '--ai-studio',
    size: '14.5 MB (.gz) / 10.7 MB (.zst)',
    binaries: 'rtk, rg, fd, tokei, eza + custom helpers',
    useCase: 'Fastest stream install for ephemeral AI Studio containers',
  },
  {
    id: 'slim',
    label: 'Slim',
    flag: '--slim',
    size: '14.5 MB (.gz) / 10.7 MB (.zst)',
    binaries: 'rtk, rg, fd, tokei, eza + custom helpers',
    useCase: 'Lightweight repo search with SHA256 verification on',
  },
  {
    id: 'minimal',
    label: 'Minimal',
    flag: '--minimal',
    size: '26.5 MB (.gz) / 19.8 MB (.zst)',
    binaries: 'uv, rtk + custom helpers',
    useCase: 'Single-file inspection (CSV, JSON, PDF, Word, logs)',
  },
  {
    id: 'core',
    label: 'Core',
    flag: '--core',
    size: '96.8 MB (.gz) / 74.0 MB (.zst)',
    binaries: 'uv, rtk, rg, fd, sd, yq, tokei, eza, mdq, htmlq, difft, ast-grep, ruff',
    useCase: 'Default Antigravity Cloud exploration, diffing, and refactoring',
  },
  {
    id: 'full',
    label: 'Full',
    flag: '--full',
    size: '552.8 MB (.gz) / 440.5 MB (.zst)',
    binaries: 'Core + dasel, ruplacer, f2, lychee, duckdb',
    useCase: 'Heavy data querying, link checking, and bulk rename',
  },
  {
    id: 'only',
    label: 'Selective',
    flag: '--only',
    size: 'Varies',
    binaries: 'Custom comma-separated binary list',
    useCase: 'Install only the specific tools you need',
  },
];

const SELECTABLE_TOOLS = [
  'uv', 'rtk', 'rg', 'fd', 'sd', 'yq', 'tokei', 'eza',
  'mdq', 'htmlq', 'difft', 'ast-grep', 'ruff', 'dasel', 'ruplacer', 'f2', 'lychee', 'duckdb',
];

export function InstallBuilder() {
  const [platform, setPlatform] = useState<Platform>('linux');
  const [mode, setMode] = useState<InstallMode>('ai-studio');
  const [selectedTools, setSelectedTools] = useState<string[]>(['rg', 'fd', 'duckdb']);
  const [ref, setRef] = useState('');
  const [withSkill, setWithSkill] = useState(false);
  const [fast, setFast] = useState(false);
  const [verify, setVerify] = useState(false);
  const [noBundle, setNoBundle] = useState(false);
  const [noPkg, setNoPkg] = useState(false);
  const [noLink, setNoLink] = useState(false);
  const [force, setForce] = useState(false);
  const [noRc, setNoRc] = useState(false);
  const [copied, setCopied] = useState(false);

  const command = useMemo(() => {
    const cleanRef = ref.trim();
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
      args.push(`--only ${selectedTools.length ? selectedTools.join(',') : 'rg,fd'}`);
    } else {
      args.push(`--${mode}`);
    }
    if (platform === 'linux') {
      if (mode === 'ai-studio' && verify) args.push('--verify');
      if (mode !== 'ai-studio' && fast) args.push('--fast');
      if (noBundle) args.push('--no-bundle');
    } else if (platform === 'android') {
      if (noPkg) args.push('--no-pkg');
      if (noLink) args.push('--no-link');
    }
    if (force) args.push('--force');
    if (noRc) args.push('--no-rc');
    if (withSkill) args.push('--with-skill');
    if (cleanRef) args.push(`--ref ${cleanRef}`);

    const urlRef = cleanRef || 'main';
    return `curl -fsSL https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/${urlRef}/install.sh | bash -s -- ${args.join(' ')}`;
  }, [platform, mode, selectedTools, ref, withSkill, fast, verify, noBundle, noPkg, noLink, force, noRc]);

  const toggleTool = (tool: string) => {
    setSelectedTools((prev) =>
      prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool]
    );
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
              Auto-detects Linux x86_64 bundles, Linux aarch64 upstream releases, and Android ARM64 (antigravity-android / Termux Bionic via pkg + static/musl).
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
                if (mode === 'ai-studio') setMode('core');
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
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-600">Select binaries</label>
                <div className="flex flex-wrap gap-1.5">
                  {SELECTABLE_TOOLS.map((tool) => {
                    const active = selectedTools.includes(tool);
                    return (
                      <button
                        key={tool}
                        type="button"
                        onClick={() => toggleTool(tool)}
                        className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {tool}
                      </button>
                    );
                  })}
                </div>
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
                  checked={withSkill}
                  onChange={(e) => setWithSkill(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Include agent skill (--with-skill)</span>
              </label>
            </div>
            {platform === 'android' && (
              <p className="text-xs text-slate-500">
                Installs <code className="font-mono text-slate-700">python</code> and Bionic-native ARM64 packages via <code className="font-mono text-slate-700">pkg</code> in one batch, fetches static/musl ARM64 GitHub releases (like <code className="font-mono text-slate-700">rtk</code>, <code className="font-mono text-slate-700">f2</code>) without requiring Python, symlinks non-conflicting commands into <code className="font-mono text-slate-700">$PREFIX/bin</code> for immediate use in new non-login sessions, and updates <code className="font-mono text-slate-700">~/.profile</code> and <code className="font-mono text-slate-700">~/.bashrc</code>.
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

      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Install Modes & Bundle Sizes</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="px-5 py-2.5">Mode</th>
                <th className="px-5 py-2.5">Flag</th>
                <th className="px-5 py-2.5">Bundle Size</th>
                <th className="px-5 py-2.5">Best For</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {MODE_INFO.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-medium text-slate-900 whitespace-nowrap">{m.label}</td>
                  <td className="px-5 py-3 font-mono text-xs text-teal-700 whitespace-nowrap">{m.flag}</td>
                  <td className="px-5 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">{m.size}</td>
                  <td className="px-5 py-3 text-slate-600">{m.useCase}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
