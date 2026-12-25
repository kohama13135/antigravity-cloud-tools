import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  GitCompare,
  KeyRound,
  Link2,
  ListTree,
  Logs,
  Menu,
  Play,
  Presentation,
  RotateCcw,
  Table2,
  TerminalSquare,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import { ApiDocs } from './components/ApiDocs.tsx';
import { InstallBuilder } from './components/InstallBuilder.tsx';
import { copyTextToClipboard } from './lib/clipboard.ts';
import {
  SAMPLE_CODE_OUTLINE,
  SAMPLE_DIFF_LEFT,
  SAMPLE_DIFF_RIGHT,
  SAMPLE_ENV,
  SAMPLE_FOLD_LOG,
  SAMPLE_MD_TOC,
  SAMPLE_MV_REF,
  SAMPLE_OPENAPI,
  SAMPLE_PEEK_CSV,
  SAMPLE_PEEK_JSON,
} from './lib/samples.ts';
import type { PeekFormat, ToolResult } from './lib/tools.ts';

type ToolId =
  | 'peek-data'
  | 'diff-struct'
  | 'fold-log'
  | 'env-peek'
  | 'code-outline'
  | 'md-toc'
  | 'openapi-peek'
  | 'mv-ref'
  | 'docx-peek'
  | 'pptx-peek'
  | 'xlsx-peek';

type ViewMode = 'install' | 'workbench' | 'api';

interface ToolMeta {
  id: ToolId;
  group: 'Data & Logs' | 'Code & Docs' | 'Office Files';
  label: string;
  description: string;
  icon: typeof Table2;
  binary?: boolean;
  accept?: string;
}

const TOOLS: ToolMeta[] = [
  {
    id: 'peek-data',
    group: 'Data & Logs',
    label: 'peek-data',
    description: 'Compact schema, null counts, and 1-row sample for JSON, JSONL, CSV, and TSV.',
    icon: Table2,
  },
  {
    id: 'diff-struct',
    group: 'Data & Logs',
    label: 'diff-struct',
    description: 'Semantic structural diff for JSON objects/arrays or keyed CSV tables.',
    icon: GitCompare,
  },
  {
    id: 'fold-log',
    group: 'Data & Logs',
    label: 'fold-log',
    description: 'Deduplicate noisy logs by normalizing timestamps, UUIDs, hex values, and numbers.',
    icon: Logs,
  },
  {
    id: 'env-peek',
    group: 'Data & Logs',
    label: 'env-peek',
    description: 'Inspect .env variable names safely with all values masked as SET or EMPTY.',
    icon: KeyRound,
  },
  {
    id: 'code-outline',
    group: 'Code & Docs',
    label: 'code-outline',
    description: 'Extract classes, interfaces, functions, and methods with line ranges.',
    icon: TerminalSquare,
  },
  {
    id: 'md-toc',
    group: 'Code & Docs',
    label: 'md-toc',
    description: 'Extract Markdown headings with exact 1-based line ranges, skipping code fences.',
    icon: ListTree,
  },
  {
    id: 'openapi-peek',
    group: 'Code & Docs',
    label: 'openapi-peek',
    description: 'Summarize OpenAPI YAML or JSON endpoints with request and response refs.',
    icon: Webhook,
  },
  {
    id: 'mv-ref',
    group: 'Code & Docs',
    label: 'mv-ref',
    description: 'Dry-run relative Markdown link rewriting when moving a file path.',
    icon: Link2,
  },
  {
    id: 'docx-peek',
    group: 'Office Files',
    label: 'docx-peek',
    description: 'Extract paragraph count, tables, headings, and preview text from .docx files.',
    icon: FileText,
    binary: true,
    accept: '.docx',
  },
  {
    id: 'pptx-peek',
    group: 'Office Files',
    label: 'pptx-peek',
    description: 'Extract slide titles and body snippets from .pptx presentations.',
    icon: Presentation,
    binary: true,
    accept: '.pptx',
  },
  {
    id: 'xlsx-peek',
    group: 'Office Files',
    label: 'xlsx-peek',
    description: 'Extract sheet names, dimensions, headers, and a sample row from .xlsx workbooks.',
    icon: FileSpreadsheet,
    binary: true,
    accept: '.xlsx,.xlsm',
  },
];

const GROUPS: ToolMeta['group'][] = ['Data & Logs', 'Code & Docs', 'Office Files'];

function defaultSample(tool: ToolId): string {
  switch (tool) {
    case 'peek-data':
      return SAMPLE_PEEK_JSON;
    case 'fold-log':
      return SAMPLE_FOLD_LOG;
    case 'env-peek':
      return SAMPLE_ENV;
    case 'code-outline':
      return SAMPLE_CODE_OUTLINE;
    case 'md-toc':
      return SAMPLE_MD_TOC;
    case 'openapi-peek':
      return SAMPLE_OPENAPI;
    case 'mv-ref':
      return SAMPLE_MV_REF;
    default:
      return '';
  }
}

function defaultFilename(tool: ToolId): string {
  switch (tool) {
    case 'code-outline':
      return 'installer.ts';
    case 'md-toc':
      return 'README.md';
    case 'openapi-peek':
      return 'openapi.yaml';
    case 'env-peek':
      return '.env';
    case 'mv-ref':
      return 'README.md';
    default:
      return 'input.txt';
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [view, setView] = useState<ViewMode>('install');
  const [activeTool, setActiveTool] = useState<ToolId>('peek-data');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [textInput, setTextInput] = useState<string>(SAMPLE_PEEK_JSON);
  const [leftInput, setLeftInput] = useState<string>(SAMPLE_DIFF_LEFT);
  const [rightInput, setRightInput] = useState<string>(SAMPLE_DIFF_RIGHT);
  const [filename, setFilename] = useState<string>('jobs.json');

  // Tool options
  const [peekFormat, setPeekFormat] = useState<PeekFormat>('auto');
  const [maxFields, setMaxFields] = useState<number>(30);
  const [maxDepth, setMaxDepth] = useState<number>(2);
  const [maxLines, setMaxLines] = useState<number>(200);
  const [diffMode, setDiffMode] = useState<'auto' | 'json' | 'csv'>('auto');
  const [diffKey, setDiffKey] = useState<string>('');
  const [ignoreListOrder, setIgnoreListOrder] = useState<boolean>(false);
  const [logMatch, setLogMatch] = useState<string>('');
  const [logRaw, setLogRaw] = useState<boolean>(false);
  const [logLimit, setLogLimit] = useState<number>(25);
  const [tocDepth, setTocDepth] = useState<number>(4);
  const [openApiFilter, setOpenApiFilter] = useState<string>('');
  const [mvSrc, setMvSrc] = useState<string>('docs/install.md');
  const [mvDst, setMvDst] = useState<string>('guides/install.md');
  const [mvOutgoing, setMvOutgoing] = useState<boolean>(true);
  const [docxPreview, setDocxPreview] = useState<number>(3);
  const [pptxPreviewChars, setPptxPreviewChars] = useState<number>(100);
  const [xlsxMaxCols, setXlsxMaxCols] = useState<number>(15);

  const [binaryFile, setBinaryFile] = useState<File | null>(null);
  const [result, setResult] = useState<ToolResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const toolMeta = useMemo(
    () => TOOLS.find((t) => t.id === activeTool) ?? TOOLS[0],
    [activeTool]
  );

  const executeTool = useCallback(
    async (overrideFile?: File | null) => {
      setRunning(true);
      setError(null);
      try {
        if (toolMeta.binary) {
          const target = overrideFile ?? binaryFile;
          if (!target) {
            setResult(null);
            setRunning(false);
            return;
          }
          const dataBase64 = await fileToBase64(target);
          const res = await fetch('/api/office-peek', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tool: activeTool,
              filename: target.name,
              dataBase64,
              maxLines,
              preview: docxPreview,
              previewChars: pptxPreviewChars,
              maxCols: xlsxMaxCols,
            }),
          });
          const data = (await res.json()) as ToolResult & { error?: string };
          if (!res.ok) throw new Error(data.error || 'Failed to inspect file');
          setResult(data);
          return;
        }

        let endpoint = `/api/${activeTool}`;
        let payload: Record<string, unknown> = {};

        switch (activeTool) {
          case 'peek-data':
            payload = { text: textInput, format: peekFormat, maxFields, maxDepth, maxLines };
            break;
          case 'diff-struct':
            payload = {
              left: leftInput,
              right: rightInput,
              mode: diffMode,
              key: diffKey,
              ignoreListOrder,
              limit: maxLines,
            };
            break;
          case 'fold-log':
            payload = { text: textInput, limit: logLimit, match: logMatch, raw: logRaw };
            break;
          case 'code-outline':
            payload = { text: textInput, filename, maxLines };
            break;
          case 'md-toc':
            payload = { text: textInput, filename, maxDepth: tocDepth, maxLines };
            break;
          case 'openapi-peek':
            payload = { text: textInput, filename, filter: openApiFilter, maxLines };
            break;
          case 'env-peek':
            payload = { text: textInput, filename };
            break;
          case 'mv-ref':
            payload = {
              text: textInput,
              mdPath: filename,
              src: mvSrc,
              dst: mvDst,
              updateOutgoing: mvOutgoing,
            };
            break;
        }

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as ToolResult & { error?: string };
        if (!res.ok) throw new Error(data.error || 'Tool execution failed');
        setResult(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unexpected error');
        setResult(null);
      } finally {
        setRunning(false);
      }
    },
    [
      activeTool,
      binaryFile,
      diffKey,
      diffMode,
      docxPreview,
      filename,
      ignoreListOrder,
      leftInput,
      logLimit,
      logMatch,
      logRaw,
      maxDepth,
      maxFields,
      maxLines,
      mvDst,
      mvOutgoing,
      mvSrc,
      openApiFilter,
      peekFormat,
      pptxPreviewChars,
      rightInput,
      textInput,
      tocDepth,
      toolMeta.binary,
      xlsxMaxCols,
    ]
  );

  const selectTool = (id: ToolId) => {
    setView('workbench');
    setActiveTool(id);
    setSidebarOpen(false);
    setError(null);
    setResult(null);
    const meta = TOOLS.find((t) => t.id === id);
    if (meta?.binary) {
      setBinaryFile(null);
      setFilename('');
    } else if (id === 'diff-struct') {
      setLeftInput(SAMPLE_DIFF_LEFT);
      setRightInput(SAMPLE_DIFF_RIGHT);
      setFilename('config.json');
    } else {
      setTextInput(defaultSample(id));
      setFilename(defaultFilename(id));
    }
  };

  useEffect(() => {
    if (view === 'workbench' && !toolMeta.binary) {
      void executeTool();
    }
    // Run automatically when switching non-binary tools
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool, view]);

  const handleLoadSample = (variant?: 'csv') => {
    setError(null);
    if (activeTool === 'peek-data' && variant === 'csv') {
      setTextInput(SAMPLE_PEEK_CSV);
      setFilename('metrics.csv');
      setPeekFormat('csv');
      return;
    }
    if (activeTool === 'peek-data') {
      setTextInput(SAMPLE_PEEK_JSON);
      setFilename('jobs.json');
      setPeekFormat('auto');
      return;
    }
    if (activeTool === 'diff-struct') {
      setLeftInput(SAMPLE_DIFF_LEFT);
      setRightInput(SAMPLE_DIFF_RIGHT);
      setDiffMode('json');
      return;
    }
    setTextInput(defaultSample(activeTool));
    setFilename(defaultFilename(activeTool));
  };

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (toolMeta.binary) {
      setBinaryFile(file);
      setFilename(file.name);
      await executeTool(file);
    } else {
      const text = await file.text();
      setFilename(file.name);
      setTextInput(text);
    }
    e.target.value = '';
  };

  const handleCopyOutput = async () => {
    if (!result?.output) return;
    const ok = await copyTextToClipboard(result.output);
    if (!ok) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownloadOutput = () => {
    if (!result?.output) return;
    const blob = new Blob([result.output], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTool}-output.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const reductionPct = useMemo(() => {
    if (!result || result.inputBytes <= 0) return null;
    const pct = Math.round(((result.inputBytes - result.outputBytes) / result.inputBytes) * 100);
    return pct;
  }, [result]);

  const cliHint = useMemo(() => {
    switch (activeTool) {
      case 'peek-data':
        return `peek-data ${filename || 'data.json'}${peekFormat !== 'auto' ? ` -f ${peekFormat}` : ''} --max-fields ${maxFields} --max-depth ${maxDepth}`;
      case 'diff-struct':
        return `diff-struct old.json new.json${diffKey ? ` --key ${diffKey}` : ''}${ignoreListOrder ? ' --ignore-list-order' : ''} -n ${maxLines}`;
      case 'fold-log':
        return `fold-log app.log -n ${logLimit}${logMatch ? ` -m "${logMatch}"` : ''}${logRaw ? ' --raw' : ''}`;
      case 'code-outline':
        return `code-outline ${filename || 'app.ts'} --max-lines ${maxLines}`;
      case 'md-toc':
        return `md-toc ${filename || 'README.md'} --max-depth ${tocDepth} --max-lines ${maxLines}`;
      case 'openapi-peek':
        return `openapi-peek ${filename || 'openapi.yaml'}${openApiFilter ? ` --filter "${openApiFilter}"` : ''}`;
      case 'env-peek':
        return `env-peek ${filename || '.env'}`;
      case 'mv-ref':
        return `mv-ref ${mvSrc} ${mvDst} --dry-run${mvOutgoing ? '' : ' --no-outgoing'}`;
      case 'docx-peek':
        return `docx-peek ${filename || 'document.docx'} --preview ${docxPreview}`;
      case 'pptx-peek':
        return `pptx-peek ${filename || 'slides.pptx'} --preview-chars ${pptxPreviewChars}`;
      case 'xlsx-peek':
        return `xlsx-peek ${filename || 'workbook.xlsx'} --max-cols ${xlsxMaxCols}`;
    }
  }, [
    activeTool,
    diffKey,
    docxPreview,
    filename,
    ignoreListOrder,
    logLimit,
    logMatch,
    logRaw,
    maxDepth,
    maxFields,
    maxLines,
    mvDst,
    mvOutgoing,
    mvSrc,
    openApiFilter,
    peekFormat,
    pptxPreviewChars,
    tocDepth,
    xlsxMaxCols,
  ]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="lg:hidden p-1.5 -ml-1.5 rounded-md text-slate-600 hover:bg-slate-100"
            aria-label="Toggle tool menu"
          >
            {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <a
            href="#install"
            onClick={(e) => {
              e.preventDefault();
              setView('install');
            }}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Antigravity Cloud Tools
          </a>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => setView('install')}
            className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
              view === 'install'
                ? 'text-slate-900 border-teal-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Install Builder
          </button>
          <button
            type="button"
            onClick={() => setView('workbench')}
            className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
              view === 'workbench'
                ? 'text-slate-900 border-teal-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Workbench
          </button>
          <button
            type="button"
            onClick={() => setView('api')}
            className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
              view === 'api'
                ? 'text-slate-900 border-teal-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            API Endpoints
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => (view === 'workbench' ? void executeTool() : setView('workbench'))}
            disabled={view === 'workbench' && running}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md whitespace-nowrap shrink-0 transition-colors"
          >
            {view === 'workbench' ? (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                {running ? 'Running...' : 'Run Tool'}
              </>
            ) : (
              'Open Workbench'
            )}
          </button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0 relative">
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-20 bg-slate-900/30 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside
          className={`${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          } fixed lg:static inset-y-14 lg:inset-y-0 left-0 z-20 w-64 shrink-0 bg-white border-r border-slate-200 overflow-y-auto transition-transform lg:translate-x-0`}
        >
          <div className="p-4 space-y-5">
            <div className="md:hidden flex flex-col gap-1 pb-4 border-b border-slate-200">
              {(['install', 'workbench', 'api'] as ViewMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setView(m);
                    setSidebarOpen(false);
                  }}
                  className={`text-left px-3 py-2 text-sm font-medium rounded-md ${
                    view === m ? 'bg-slate-100 text-slate-900' : 'text-slate-600'
                  }`}
                >
                  {m === 'install' ? 'Install Builder' : m === 'workbench' ? 'Workbench' : 'API Endpoints'}
                </button>
              ))}
            </div>

            {GROUPS.map((group) => (
              <div key={group} className="space-y-1">
                <div className="px-2.5 pb-1 text-xs font-medium text-slate-500">{group}</div>
                {TOOLS.filter((t) => t.group === group).map((tool) => {
                  const Icon = tool.icon;
                  const active = view === 'workbench' && activeTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => selectTool(tool.id)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-sm rounded-md transition-colors text-left ${
                        active
                          ? 'bg-teal-50 text-teal-800 font-semibold'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0 opacity-80" aria-hidden="true" />
                      <span className="font-mono text-xs truncate">{tool.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </aside>

        <main className="flex-1 min-w-0 p-4 lg:p-6 max-w-[1440px]">
          {view === 'api' && <ApiDocs />}
          {view === 'install' && <InstallBuilder />}

          {view === 'workbench' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="text-xl font-bold tracking-tight text-slate-900 font-mono">
                    {toolMeta.label}
                  </h1>
                  <p className="text-sm text-slate-600 mt-0.5">{toolMeta.description}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!toolMeta.binary && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleLoadSample()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        Load Sample
                      </button>
                      {activeTool === 'peek-data' && (
                        <button
                          type="button"
                          onClick={() => handleLoadSample('csv')}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          Sample CSV
                        </button>
                      )}
                    </>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={toolMeta.accept}
                    className="hidden"
                    onChange={handleFileSelected}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Upload File
                  </button>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs text-slate-700">
                {!toolMeta.binary && activeTool !== 'diff-struct' && (
                  <label className="inline-flex items-center gap-2">
                    <span className="text-slate-500">Filename</span>
                    <input
                      type="text"
                      value={filename}
                      onChange={(e) => setFilename(e.target.value)}
                      className="w-32 px-2 py-1 font-mono border border-slate-200 rounded focus:outline-none focus:border-teal-600"
                    />
                  </label>
                )}

                {activeTool === 'peek-data' && (
                  <>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">Format</span>
                      <select
                        value={peekFormat}
                        onChange={(e) => setPeekFormat(e.target.value as PeekFormat)}
                        className="px-2 py-1 border border-slate-200 rounded bg-white"
                      >
                        <option value="auto">Auto</option>
                        <option value="json">JSON</option>
                        <option value="jsonl">JSONL</option>
                        <option value="csv">CSV</option>
                        <option value="tsv">TSV</option>
                      </select>
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">Max fields</span>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={maxFields}
                        onChange={(e) => setMaxFields(Number(e.target.value) || 30)}
                        className="w-16 px-2 py-1 font-mono tabular-nums border border-slate-200 rounded"
                      />
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">Max depth</span>
                      <input
                        type="number"
                        min={0}
                        max={8}
                        value={maxDepth}
                        onChange={(e) => setMaxDepth(Number(e.target.value))}
                        className="w-14 px-2 py-1 font-mono tabular-nums border border-slate-200 rounded"
                      />
                    </label>
                  </>
                )}

                {activeTool === 'diff-struct' && (
                  <>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">Mode</span>
                      <select
                        value={diffMode}
                        onChange={(e) => setDiffMode(e.target.value as 'auto' | 'json' | 'csv')}
                        className="px-2 py-1 border border-slate-200 rounded bg-white"
                      >
                        <option value="auto">Auto</option>
                        <option value="json">JSON</option>
                        <option value="csv">CSV</option>
                      </select>
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">CSV key</span>
                      <input
                        type="text"
                        value={diffKey}
                        onChange={(e) => setDiffKey(e.target.value)}
                        placeholder="id"
                        className="w-24 px-2 py-1 font-mono border border-slate-200 rounded"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ignoreListOrder}
                        onChange={(e) => setIgnoreListOrder(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      <span>Ignore list order</span>
                    </label>
                  </>
                )}

                {activeTool === 'fold-log' && (
                  <>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">Filter regex</span>
                      <input
                        type="text"
                        value={logMatch}
                        onChange={(e) => setLogMatch(e.target.value)}
                        placeholder="ERROR|WARN"
                        className="w-32 px-2 py-1 font-mono border border-slate-200 rounded"
                      />
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">Limit</span>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={logLimit}
                        onChange={(e) => setLogLimit(Number(e.target.value) || 25)}
                        className="w-16 px-2 py-1 font-mono tabular-nums border border-slate-200 rounded"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={logRaw}
                        onChange={(e) => setLogRaw(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      <span>Disable normalization (--raw)</span>
                    </label>
                  </>
                )}

                {activeTool === 'md-toc' && (
                  <label className="inline-flex items-center gap-2">
                    <span className="text-slate-500">Max depth</span>
                    <input
                      type="number"
                      min={1}
                      max={6}
                      value={tocDepth}
                      onChange={(e) => setTocDepth(Number(e.target.value) || 4)}
                      className="w-14 px-2 py-1 font-mono tabular-nums border border-slate-200 rounded"
                    />
                  </label>
                )}

                {activeTool === 'openapi-peek' && (
                  <label className="inline-flex items-center gap-2">
                    <span className="text-slate-500">Filter</span>
                    <input
                      type="text"
                      value={openApiFilter}
                      onChange={(e) => setOpenApiFilter(e.target.value)}
                      placeholder="post or /api"
                      className="w-36 px-2 py-1 font-mono border border-slate-200 rounded"
                    />
                  </label>
                )}

                {activeTool === 'mv-ref' && (
                  <>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">Move from</span>
                      <input
                        type="text"
                        value={mvSrc}
                        onChange={(e) => setMvSrc(e.target.value)}
                        className="w-36 px-2 py-1 font-mono border border-slate-200 rounded"
                      />
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <span className="text-slate-500">to</span>
                      <input
                        type="text"
                        value={mvDst}
                        onChange={(e) => setMvDst(e.target.value)}
                        className="w-36 px-2 py-1 font-mono border border-slate-200 rounded"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mvOutgoing}
                        onChange={(e) => setMvOutgoing(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      <span>Update outgoing links</span>
                    </label>
                  </>
                )}

                {activeTool === 'docx-peek' && (
                  <label className="inline-flex items-center gap-2">
                    <span className="text-slate-500">Preview paragraphs</span>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={docxPreview}
                      onChange={(e) => setDocxPreview(Number(e.target.value))}
                      className="w-16 px-2 py-1 font-mono tabular-nums border border-slate-200 rounded"
                    />
                  </label>
                )}

                {activeTool === 'pptx-peek' && (
                  <label className="inline-flex items-center gap-2">
                    <span className="text-slate-500">Preview chars</span>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={pptxPreviewChars}
                      onChange={(e) => setPptxPreviewChars(Number(e.target.value))}
                      className="w-16 px-2 py-1 font-mono tabular-nums border border-slate-200 rounded"
                    />
                  </label>
                )}

                {activeTool === 'xlsx-peek' && (
                  <label className="inline-flex items-center gap-2">
                    <span className="text-slate-500">Max cols</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={xlsxMaxCols}
                      onChange={(e) => setXlsxMaxCols(Number(e.target.value) || 15)}
                      className="w-16 px-2 py-1 font-mono tabular-nums border border-slate-200 rounded"
                    />
                  </label>
                )}

                {activeTool !== 'fold-log' && activeTool !== 'env-peek' && (
                  <label className="inline-flex items-center gap-2">
                    <span className="text-slate-500">Max lines</span>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={maxLines}
                      onChange={(e) => setMaxLines(Number(e.target.value) || 200)}
                      className="w-16 px-2 py-1 font-mono tabular-nums border border-slate-200 rounded"
                    />
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
                {/* Input Panel */}
                <section className="bg-white border border-slate-200 rounded-lg flex flex-col min-h-[440px]">
                  <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
                    <span className="font-medium text-slate-700">
                      {activeTool === 'diff-struct'
                        ? 'Left (Old) & Right (New) Inputs'
                        : toolMeta.binary
                          ? 'Upload Office Archive'
                          : 'Input'}
                    </span>
                    {!toolMeta.binary && (
                      <span className="font-mono tabular-nums">
                        {formatBytes(
                          new TextEncoder().encode(
                            activeTool === 'diff-struct' ? `${leftInput}\n${rightInput}` : textInput
                          ).length
                        )}
                      </span>
                    )}
                  </div>

                  {toolMeta.binary ? (
                    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                      <Upload className="w-8 h-8 text-slate-400 mb-3" aria-hidden="true" />
                      <p className="text-sm font-medium text-slate-800">
                        {binaryFile
                          ? `Selected: ${binaryFile.name} (${formatBytes(binaryFile.size)})`
                          : `Drop or select a ${toolMeta.accept} file`}
                      </p>
                      <p className="text-xs text-slate-500 mt-1 max-w-sm">
                        Parsed locally on the server via ZIP/XML inspection — no Office suite or Python required.
                      </p>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                      >
                        Choose {toolMeta.accept} File
                      </button>
                    </div>
                  ) : activeTool === 'diff-struct' ? (
                    <div className="flex-1 grid grid-rows-2 divide-y divide-slate-200">
                      <div className="flex flex-col min-h-[200px]">
                        <div className="px-3 py-1.5 bg-slate-50 text-xs font-medium text-slate-600 border-b border-slate-100">
                          Left (old)
                        </div>
                        <textarea
                          value={leftInput}
                          onChange={(e) => setLeftInput(e.target.value)}
                          spellCheck={false}
                          className="flex-1 w-full p-3 text-xs font-mono leading-relaxed text-slate-800 resize-none focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col min-h-[200px]">
                        <div className="px-3 py-1.5 bg-slate-50 text-xs font-medium text-slate-600 border-b border-slate-100">
                          Right (new)
                        </div>
                        <textarea
                          value={rightInput}
                          onChange={(e) => setRightInput(e.target.value)}
                          spellCheck={false}
                          className="flex-1 w-full p-3 text-xs font-mono leading-relaxed text-slate-800 resize-none focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : (
                    <textarea
                      value={textInput}
                      onChange={(e) => setTextInput(e.target.value)}
                      spellCheck={false}
                      placeholder="Paste content here or upload a file..."
                      className="flex-1 w-full p-4 text-xs font-mono leading-relaxed text-slate-800 resize-none focus:outline-none min-h-[390px]"
                    />
                  )}
                </section>

                {/* Output Panel */}
                <section className="bg-slate-900 text-slate-100 border border-slate-800 rounded-lg flex flex-col min-h-[440px]">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-3">
                    <div className="text-xs text-slate-400 font-mono tabular-nums truncate">
                      {result ? (
                        <>
                          {formatBytes(result.inputBytes)} → {formatBytes(result.outputBytes)}
                          {reductionPct !== null && (
                            <span className="ml-2 text-teal-400">
                              ({reductionPct >= 0 ? `${reductionPct}% smaller` : `${Math.abs(reductionPct)}% larger`})
                            </span>
                          )}
                        </>
                      ) : (
                        'Output'
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleCopyOutput}
                        disabled={!result?.output}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40 rounded transition-colors"
                      >
                        {copied ? <Check className="w-3.5 h-3.5 text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadOutput}
                        disabled={!result?.output}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40 rounded transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Save
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 p-4 overflow-auto">
                    {error ? (
                      <pre className="text-xs font-mono text-rose-400 whitespace-pre-wrap break-words">
                        Error: {error}
                      </pre>
                    ) : result ? (
                      <pre className="text-xs font-mono leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
                        {result.output}
                      </pre>
                    ) : (
                      <p className="text-xs font-mono text-slate-500">
                        {toolMeta.binary
                          ? 'Upload a file to inspect its structure.'
                          : 'Click "Run Tool" to generate compact output.'}
                      </p>
                    )}
                  </div>

                  <div className="px-4 py-2 border-t border-slate-800 bg-slate-950/60 text-xs font-mono text-slate-400 truncate">
                    $ {cliHint}
                  </div>
                </section>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
