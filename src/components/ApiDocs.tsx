import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyTextToClipboard } from '../lib/clipboard';

const ENDPOINTS = [
  {
    method: 'POST',
    path: '/api/peek-data',
    description: 'Compact schema, null counts, and 1-row sample for JSON, JSONL, CSV, or TSV.',
    body: '{"text":"[{\\"id\\":1,\\"ok\\":true}]","format":"auto","maxFields":30,"maxDepth":2}',
  },
  {
    method: 'POST',
    path: '/api/diff-struct',
    description: 'Semantic diff for JSON objects/arrays or keyed CSV tables.',
    body: '{"left":"{\\"a\\":1}","right":"{\\"a\\":2}","ignoreListOrder":false}',
  },
  {
    method: 'POST',
    path: '/api/fold-log',
    description: 'Normalize timestamps, UUIDs, hex, and numbers to rank repeated log patterns.',
    body: '{"text":"2026-01-01T00:00:00Z INFO req 100\\n2026-01-01T00:00:01Z INFO req 200","limit":25}',
  },
  {
    method: 'POST',
    path: '/api/code-outline',
    description: 'Extract class, interface, function, and method signatures with line numbers.',
    body: '{"filename":"app.ts","text":"export function hello(name: string) { return name; }"}',
  },
  {
    method: 'POST',
    path: '/api/md-toc',
    description: 'Extract Markdown headings with exact 1-based line ranges, skipping code fences.',
    body: '{"filename":"README.md","text":"# Title\\n## Section","maxDepth":4}',
  },
  {
    method: 'POST',
    path: '/api/openapi-peek',
    description: 'Summarize OpenAPI YAML or JSON endpoints with request/response schema names.',
    body: '{"filename":"openapi.yaml","filter":"","text":"openapi: 3.1.0\\ninfo:\\n  title: Demo\\n  version: 1.0\\npaths:\\n  /ping:\\n    get:\\n      summary: Ping"}',
  },
  {
    method: 'POST',
    path: '/api/env-peek',
    description: 'Inspect .env keys safely with all values masked as SET or EMPTY.',
    body: '{"filename":".env","text":"PORT=3000\\nSECRET_KEY="}',
  },
  {
    method: 'POST',
    path: '/api/mv-ref',
    description: 'Dry-run relative Markdown link rewriting when moving a file path.',
    body: '{"mdPath":"README.md","src":"docs/a.md","dst":"guides/a.md","text":"See [A](./docs/a.md)"}',
  },
  {
    method: 'POST',
    path: '/api/office-peek',
    description: 'Parse base64-encoded .docx, .pptx, or .xlsx archives using ZIP/XML inspection.',
    body: '{"tool":"docx-peek","filename":"report.docx","dataBase64":"<base64>"}',
  },
  {
    method: 'GET',
    path: '/api/health',
    description: 'Return service readiness and available tool names.',
    body: '',
  },
];

export function ApiDocs() {
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const copyCurl = async (ep: (typeof ENDPOINTS)[number]) => {
    const origin = window.location.origin;
    const cmd =
      ep.method === 'GET'
        ? `curl -s ${origin}${ep.path}`
        : `curl -s -X POST ${origin}${ep.path} -H "Content-Type: application/json" -d '${ep.body}'`;
    const ok = await copyTextToClipboard(cmd);
    if (!ok) return;
    setCopiedPath(ep.path);
    setTimeout(() => setCopiedPath(null), 1600);
  };

  return (
    <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200">
        <h2 className="text-base font-semibold text-slate-900">REST API Endpoints</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Every ported CLI tool is exposed directly over HTTP on this server.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              <th className="px-5 py-2.5">Method</th>
              <th className="px-5 py-2.5">Endpoint</th>
              <th className="px-5 py-2.5">Purpose</th>
              <th className="px-5 py-2.5 text-right">Example</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {ENDPOINTS.map((ep) => (
              <tr key={ep.path} className="hover:bg-slate-50/70">
                <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">
                  {ep.method}
                </td>
                <td className="px-5 py-3 font-mono text-xs text-teal-700 whitespace-nowrap">
                  {ep.path}
                </td>
                <td className="px-5 py-3 text-slate-600">{ep.description}</td>
                <td className="px-5 py-3 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => copyCurl(ep)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-100 transition-colors"
                  >
                    {copiedPath === ep.path ? (
                      <Check className="w-3.5 h-3.5 text-teal-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedPath === ep.path ? 'Copied' : 'Copy curl'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
