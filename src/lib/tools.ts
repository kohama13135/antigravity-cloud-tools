export type PeekFormat = 'auto' | 'json' | 'jsonl' | 'csv' | 'tsv';

export interface ToolResult {
  output: string;
  inputBytes: number;
  outputBytes: number;
  inputLines: number;
  outputLines: number;
  truncated: boolean;
}

function byteLen(s: string): number {
  return new TextEncoder().encode(s).length;
}

function lineCount(s: string): number {
  if (!s) return 0;
  return s.split(/\r?\n/).length;
}

export function applyMaxLines(lines: string[], maxLines: number): { text: string; truncated: boolean } {
  if (maxLines > 0 && lines.length > maxLines) {
    const shown = lines.slice(0, maxLines);
    shown.push(`... (truncated, showing ${maxLines} of ${lines.length} lines)`);
    return { text: shown.join('\n'), truncated: true };
  }
  return { text: lines.join('\n'), truncated: false };
}

export function buildResult(input: string | number, lines: string[], maxLines = 200): ToolResult {
  const { text, truncated } = applyMaxLines(lines, maxLines);
  const inBytes = typeof input === 'number' ? input : byteLen(input);
  const inLines = typeof input === 'number' ? 0 : lineCount(input);
  return {
    output: text,
    inputBytes: inBytes,
    outputBytes: byteLen(text),
    inputLines: inLines,
    outputLines: lines.length,
    truncated,
  };
}

function trunc(val: unknown, width = 40): string {
  let s =
    val !== null && typeof val === 'object' ? JSON.stringify(val) : String(val);
  s = s.replace(/\r/g, ' ').replace(/\n/g, '\\n');
  return s.length <= width ? s : `${s.slice(0, Math.max(0, width - 3))}...`;
}

function typeName(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'boolean') return 'bool';
  if (typeof val === 'number') return Number.isInteger(val) ? 'int' : 'float';
  if (typeof val === 'string') return 'str';
  if (Array.isArray(val)) return 'list';
  if (typeof val === 'object') return 'obj';
  return typeof val;
}

function parseDelimited(text: string, delimiter: string): { headers: string[]; rows: Record<string, string>[] } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c !== '') || rows.length === 0) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, ''));
  const objects: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      rec[headers[c]] = rows[r][c] ?? '';
    }
    objects.push(rec);
  }
  return { headers, rows: objects };
}

function summarizeRecords(records: Record<string, unknown>[], maxFields: number): string[] {
  if (records.length === 0) return ['(0 records)'];
  const types = new Map<string, Map<string, number>>();
  const nulls = new Map<string, number>();
  const samples = new Map<string, unknown>();

  for (const rec of records) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
    for (const [k, v] of Object.entries(rec)) {
      let counter = types.get(k);
      if (!counter) {
        counter = new Map();
        types.set(k, counter);
      }
      const t = typeName(v);
      counter.set(t, (counter.get(t) ?? 0) + 1);
      if (v === null || v === undefined || v === '') {
        nulls.set(k, (nulls.get(k) ?? 0) + 1);
      } else if (!samples.has(k)) {
        samples.set(k, v);
      }
    }
  }

  const lines: string[] = [`fields (${types.size}):`];
  let i = 0;
  for (const [k, tc] of types.entries()) {
    if (i >= maxFields) {
      lines.push(`  ... +${types.size - maxFields} more fields`);
      break;
    }
    const tStr = [...tc.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([t]) => t)
      .join('|');
    const n = nulls.get(k) ?? 0;
    const nStr = n > 0 ? ` null=${n}` : '';
    const sStr = samples.has(k) ? ` ex=${trunc(samples.get(k))}` : '';
    lines.push(`  ${k}: ${tStr}${nStr}${sStr}`);
    i++;
  }
  return lines;
}

function summarizeJsonValue(val: unknown, depth: number, maxDepth: number, maxFields: number): string[] {
  if (Array.isArray(val)) {
    if (val.length === 0) return ['list[0]'];
    const sampleHead = val.slice(0, 20);
    if (sampleHead.every((x) => x !== null && typeof x === 'object' && !Array.isArray(x))) {
      return [
        `list[${val.length}] of obj`,
        ...summarizeRecords(val.slice(0, 500) as Record<string, unknown>[], maxFields),
      ];
    }
    const counts = new Map<string, number>();
    for (const x of val.slice(0, 200)) {
      const t = typeName(x);
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    const tStr = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([t, c]) => `${t}:${c}`)
      .join('|');
    return [`list[${val.length}] (${tStr}) ex=${trunc(val[0])}`];
  }

  if (val !== null && typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    const lines: string[] = [`obj[${entries.length}]:`];
    for (let i = 0; i < entries.length; i++) {
      if (i >= maxFields) {
        lines.push(`  ... +${entries.length - maxFields} more keys`);
        break;
      }
      const [k, v] = entries[i];
      if (v !== null && typeof v === 'object' && depth < maxDepth) {
        const sub = summarizeJsonValue(v, depth + 1, maxDepth, maxFields);
        lines.push(`  ${k}: ${sub[0]}`);
        for (const s of sub.slice(1, 6)) {
          lines.push(`    ${s}`);
        }
        if (sub.length > 6) {
          lines.push(`    ... +${sub.length - 6} lines`);
        }
      } else {
        lines.push(`  ${k}: ${typeName(v)} ex=${trunc(v)}`);
      }
    }
    return lines;
  }

  return [`${typeName(val)}: ${trunc(val, 80)}`];
}

export function detectPeekFormat(text: string, hint?: string): Exclude<PeekFormat, 'auto'> {
  if (hint && hint !== 'auto') {
    if (hint === 'json' || hint === 'jsonl' || hint === 'csv' || hint === 'tsv') return hint;
  }
  const stripped = text.trimStart();
  if (stripped.startsWith('{') || stripped.startsWith('[')) {
    try {
      JSON.parse(stripped);
      return 'json';
    } catch {
      return 'jsonl';
    }
  }
  const firstLine = stripped.split(/\r?\n/, 1)[0] ?? '';
  if (firstLine.includes('\t') && !firstLine.includes(',')) return 'tsv';
  return 'csv';
}

export function runPeekData(
  text: string,
  options: { format?: PeekFormat; maxFields?: number; maxDepth?: number; maxLines?: number } = {}
): ToolResult {
  const maxFields = Math.max(1, options.maxFields ?? 30);
  const maxDepth = Math.max(0, options.maxDepth ?? 2);
  const maxLines = options.maxLines ?? 200;
  const clean = text.replace(/^\uFEFF/, '');
  if (!clean.trim()) {
    return buildResult(text, ['(empty input)'], maxLines);
  }

  const fmt = detectPeekFormat(clean, options.format);
  let lines: string[];

  if (fmt === 'json') {
    const data = JSON.parse(clean) as unknown;
    lines = summarizeJsonValue(data, 0, maxDepth, maxFields);
  } else if (fmt === 'jsonl') {
    const objs: Record<string, unknown>[] = [];
    let other = 0;
    let total = 0;
    for (const raw of clean.split(/\r?\n/)) {
      const s = raw.trim();
      if (!s) continue;
      total++;
      if (objs.length + other < 500) {
        const v = JSON.parse(s) as unknown;
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
          objs.push(v as Record<string, unknown>);
        } else {
          other++;
        }
      }
    }
    const head = `jsonl: ${total} rows${total > 500 ? ` (sampled ${objs.length})` : ''}`;
    lines = objs.length > 0 ? [head, ...summarizeRecords(objs, maxFields)] : [`${head} (non-object rows: ${other})`];
  } else {
    const delimiter = fmt === 'tsv' ? '\t' : ',';
    const { headers, rows } = parseDelimited(clean, delimiter);
    const head = `${fmt}: ${rows.length} rows, ${headers.length} cols`;
    lines = [head, ...summarizeRecords(rows.slice(0, 500), maxFields)];
  }

  return buildResult(text, lines, maxLines);
}

function fmtJson(val: unknown, width = 50): string {
  const s = JSON.stringify(val);
  return s.length <= width ? s : `${s.slice(0, Math.max(0, width - 3))}...`;
}

function jsonKind(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function diffJsonValues(a: unknown, b: unknown, path: string, ignoreListOrder: boolean): string[] {
  const ka = jsonKind(a);
  const kb = jsonKind(b);
  if (ka !== kb) {
    return [`~ ${path}: ${fmtJson(a)} -> ${fmtJson(b)}`];
  }
  if (ka === 'object') {
    const oa = a as Record<string, unknown>;
    const ob = b as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(oa), ...Object.keys(ob)])].sort();
    const diffs: string[] = [];
    for (const k of keys) {
      const sub = `${path}.${k}`;
      if (!(k in oa)) {
        diffs.push(`+ ${sub}: ${fmtJson(ob[k])}`);
      } else if (!(k in ob)) {
        diffs.push(`- ${sub}: ${fmtJson(oa[k])}`);
      } else {
        diffs.push(...diffJsonValues(oa[k], ob[k], sub, ignoreListOrder));
      }
    }
    return diffs;
  }
  if (ka === 'array') {
    const aa = a as unknown[];
    const ab = b as unknown[];
    const allPrimitive = [...aa, ...ab].every((x) => x === null || typeof x !== 'object');
    if (ignoreListOrder && allPrimitive) {
      const sa = [...aa].map(String).sort();
      const sb = [...ab].map(String).sort();
      if (sa.length === sb.length && sa.every((v, i) => v === sb[i])) return [];
      return [`~ ${path}: ${fmtJson(aa)} -> ${fmtJson(ab)}`];
    }
    const diffs: string[] = [];
    const n = Math.max(aa.length, ab.length);
    for (let i = 0; i < n; i++) {
      const sub = `${path}[${i}]`;
      if (i >= aa.length) diffs.push(`+ ${sub}: ${fmtJson(ab[i])}`);
      else if (i >= ab.length) diffs.push(`- ${sub}: ${fmtJson(aa[i])}`);
      else diffs.push(...diffJsonValues(aa[i], ab[i], sub, ignoreListOrder));
    }
    return diffs;
  }
  if (a !== b) {
    return [`~ ${path}: ${fmtJson(a)} -> ${fmtJson(b)}`];
  }
  return [];
}

export function runDiffStruct(
  left: string,
  right: string,
  options: { mode?: 'auto' | 'json' | 'csv'; key?: string; ignoreListOrder?: boolean; limit?: number } = {}
): ToolResult {
  const limit = Math.max(1, options.limit ?? 50);
  const mode =
    options.mode && options.mode !== 'auto'
      ? options.mode
      : left.trimStart().startsWith('{') || left.trimStart().startsWith('[')
        ? 'json'
        : 'csv';

  let diffs: string[];
  if (mode === 'csv') {
    const pa = parseDelimited(left.replace(/^\uFEFF/, ''), ',');
    const pb = parseDelimited(right.replace(/^\uFEFF/, ''), ',');
    diffs = [];
    const colsEqual =
      pa.headers.length === pb.headers.length && pa.headers.every((c, i) => c === pb.headers[i]);
    if (!colsEqual) {
      const added = pb.headers.filter((c) => !pa.headers.includes(c));
      const removed = pa.headers.filter((c) => !pb.headers.includes(c));
      if (added.length) diffs.push(`+ cols: ${JSON.stringify(added)}`);
      if (removed.length) diffs.push(`- cols: ${JSON.stringify(removed)}`);
    }
    const key = options.key?.trim();
    if (key) {
      const ma = new Map(pa.rows.map((r) => [r[key] ?? '', r]));
      const mb = new Map(pb.rows.map((r) => [r[key] ?? '', r]));
      const keys = [...new Set([...ma.keys(), ...mb.keys()])].sort();
      for (const k of keys) {
        if (!ma.has(k)) diffs.push(`+ row[${key}=${k}]`);
        else if (!mb.has(k)) diffs.push(`- row[${key}=${k}]`);
        else {
          const ra = ma.get(k)!;
          const rb = mb.get(k)!;
          for (const c of [...new Set([...Object.keys(ra), ...Object.keys(rb)])].sort()) {
            if (ra[c] !== rb[c]) {
              diffs.push(`~ row[${key}=${k}].${c}: ${fmtJson(ra[c] ?? null)} -> ${fmtJson(rb[c] ?? null)}`);
            }
          }
        }
      }
    } else {
      const n = Math.max(pa.rows.length, pb.rows.length);
      for (let i = 0; i < n; i++) {
        if (i >= pa.rows.length) diffs.push(`+ row[${i}]`);
        else if (i >= pb.rows.length) diffs.push(`- row[${i}]`);
        else {
          const ra = pa.rows[i];
          const rb = pb.rows[i];
          for (const c of [...new Set([...Object.keys(ra), ...Object.keys(rb)])].sort()) {
            if (ra[c] !== rb[c]) {
              diffs.push(`~ row[${i}].${c}: ${fmtJson(ra[c] ?? null)} -> ${fmtJson(rb[c] ?? null)}`);
            }
          }
        }
      }
    }
  } else {
    const ja = JSON.parse(left.replace(/^\uFEFF/, '')) as unknown;
    const jb = JSON.parse(right.replace(/^\uFEFF/, '')) as unknown;
    diffs = diffJsonValues(ja, jb, '$', Boolean(options.ignoreListOrder));
  }

  const combinedInput = `${left}\n${right}`;
  if (diffs.length === 0) {
    return buildResult(combinedInput, ['no differences'], limit);
  }
  const lines = diffs.slice(0, limit);
  if (diffs.length > limit) {
    lines.push(`... +${diffs.length - limit} more differences (total ${diffs.length})`);
  }
  return {
    output: lines.join('\n'),
    inputBytes: byteLen(combinedInput),
    outputBytes: byteLen(lines.join('\n')),
    inputLines: lineCount(combinedInput),
    outputLines: diffs.length,
    truncated: diffs.length > limit,
  };
}

const LOG_PATTERNS: [RegExp, string][] = [
  [/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<TS>'],
  [/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g, '<UUID>'],
  [/0x[0-9a-fA-F]+/g, '<HEX>'],
  [/\b\d+\b/g, '<N>'],
];

function normalizeLogLine(line: string): string {
  let s = line.trim();
  for (const [pat, repl] of LOG_PATTERNS) {
    s = s.replace(pat, repl);
  }
  return s;
}

export function runFoldLog(
  text: string,
  options: { limit?: number; match?: string; raw?: boolean } = {}
): ToolResult {
  const limit = Math.max(1, options.limit ?? 25);
  const matchPattern = options.match?.trim() ?? '';
  let rx: RegExp | null = null;
  if (matchPattern) {
    if (matchPattern.length > 200) {
      throw new Error('Filter regex exceeds maximum length of 200 characters');
    }
    if (/\([^)]*[+*][^)]*\)[+*]|\([^)]*\{[^}]*\}[^)]*\)[+*]/.test(matchPattern)) {
      throw new Error('Filter regex contains unsupported nested quantifiers');
    }
    rx = new RegExp(matchPattern, 'i');
  }
  const counts = new Map<string, number>();
  const samples = new Map<string, string>();
  let total = 0;

  for (const rawLine of text.split(/\r?\n/)) {
    const s = rawLine.trim();
    if (!s) continue;
    if (rx && !rx.test(s)) continue;
    total++;
    const key = options.raw ? s : normalizeLogLine(s);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!samples.has(key)) samples.set(key, s);
  }

  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const lines: string[] = [`lines: ${total}, unique: ${ranked.length}`];
  for (const [key, cnt] of ranked.slice(0, limit)) {
    const sample = samples.get(key) ?? key;
    const clipped = sample.length <= 140 ? sample : `${sample.slice(0, 137)}...`;
    lines.push(`[${String(cnt).padStart(5, ' ')}] ${clipped}`);
  }
  if (ranked.length > limit) {
    lines.push(`... +${ranked.length - limit} more patterns`);
  }

  return {
    output: lines.join('\n'),
    inputBytes: byteLen(text),
    outputBytes: byteLen(lines.join('\n')),
    inputLines: lineCount(text),
    outputLines: lines.length,
    truncated: ranked.length > limit,
  };
}

const OUTLINE_PATTERNS: [string, RegExp][] = [
  ['class', /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:class|interface|struct|enum|trait|type)\s+([A-Za-z_]\w*)/],
  ['func', /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|func|fn|def)\s+([A-Za-z_]\w*\s*\([^)]*\))/],
  ['method', /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/],
  ['sh-fn', /^\s*([A-Za-z_]\w*)\s*\(\)\s*\{/],
  ['py-class', /^\s*class\s+([A-Za-z_]\w*)(?:\([^)]*\))?\s*:/],
  ['py-def', /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*\s*\([^)]*\))/],
];

export function runCodeOutline(
  text: string,
  options: { filename?: string; maxLines?: number } = {}
): ToolResult {
  const filename = options.filename?.trim() || 'input.ts';
  const maxLines = options.maxLines ?? 200;
  const lines = text.split(/\r?\n/);
  const isPython = filename.endsWith('.py') || (lines[0]?.includes('python') ?? false);
  const out: string[] = [
    `FILE\t${filename}\tlines=${lines.length}${isPython ? '\tlang=python' : ''}`,
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isPython) {
      const mClass = /^\s*class\s+([A-Za-z_]\w*)/.exec(line);
      const mDef = /^(\s*)(async\s+)?def\s+([A-Za-z_]\w*\s*\([^)]*\))/.exec(line);
      if (mClass) {
        const indent = line.match(/^\s*/)?.[0].length ?? 0;
        let end = i + 1;
        for (let j = i + 1; j < lines.length; j++) {
          const l = lines[j];
          if (!l.trim() || l.trimStart().startsWith('#')) continue;
          const li = l.match(/^\s*/)?.[0].length ?? 0;
          if (li <= indent) break;
          end = j + 1;
        }
        out.push(`L${i + 1}-L${end}\tclass ${mClass[1]}`);
        continue;
      }
      if (mDef) {
        const indent = mDef[1].length;
        let end = i + 1;
        for (let j = i + 1; j < lines.length; j++) {
          const l = lines[j];
          if (!l.trim() || l.trimStart().startsWith('#')) continue;
          const li = l.match(/^\s*/)?.[0].length ?? 0;
          if (li <= indent) break;
          end = j + 1;
        }
        const pad = indent >= 4 ? '  ' : '';
        out.push(`L${i + 1}-L${end}\t${pad}${mDef[2] ? 'async def' : 'def'} ${mDef[3]}`);
        continue;
      }
    }

    for (const [kind, pat] of OUTLINE_PATTERNS) {
      if (pat.test(line)) {
        out.push(`L${i + 1}\t${kind}\t${line.trim().slice(0, 120)}`);
        break;
      }
    }
  }

  return buildResult(text, out, maxLines);
}

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

export function runMdToc(
  text: string,
  options: { filename?: string; maxDepth?: number; maxLines?: number } = {}
): ToolResult {
  const filename = options.filename?.trim() || 'README.md';
  const maxDepth = Math.min(6, Math.max(1, options.maxDepth ?? 4));
  const maxLines = options.maxLines ?? 200;
  const lines = text.split(/\r?\n/);
  const total = lines.length;

  let inFence = false;
  let fenceChar = '';
  const headings: { start: number; lvl: number; title: string }[] = [];

  for (let i = 0; i < total; i++) {
    const line = lines[i];
    const mFence = FENCE_RE.exec(line);
    if (mFence) {
      const ch = mFence[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (inFence) continue;
    const m = HEADING_RE.exec(line);
    if (m && m[1].length <= maxDepth) {
      headings.push({ start: i + 1, lvl: m[1].length, title: m[2].trim() });
    }
  }

  const out: string[] = [`FILE\t${filename}\tlines=${total}\theadings=${headings.length}`];
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    let end = total;
    for (let j = i + 1; j < headings.length; j++) {
      if (headings[j].lvl <= h.lvl) {
        end = headings[j].start - 1;
        break;
      }
    }
    const indent = '  '.repeat(h.lvl - 1);
    out.push(`L${h.start}-L${end}\t${indent}${'#'.repeat(h.lvl)} ${h.title}`);
  }

  return buildResult(text, out, maxLines);
}

export function runEnvPeek(text: string, options: { filename?: string } = {}): ToolResult {
  const filename = options.filename?.trim() || '.env';
  const keys: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    let k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1);
    if (k.startsWith('export ')) k = k.slice(7).trim();
    const state = v.trim().replace(/^["']|["']$/g, '') ? 'SET' : 'EMPTY';
    keys.push(`${k}=${state}`);
  }
  const out = [`ENV\t${filename}\tkeys=${keys.length}`, ...keys.map((item) => `  ${item}`)];
  return buildResult(text, out, 200);
}

function normalizePosix(p: string): string {
  const isAbs = p.startsWith('/');
  const parts = p.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else if (!isAbs) stack.push('..');
    } else {
      stack.push(part);
    }
  }
  return (isAbs ? '/' : '') + stack.join('/');
}

function dirnamePosix(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx <= 0 ? '' : p.slice(0, idx);
}

function relativePosix(fromDir: string, toFile: string): string {
  const from = fromDir ? fromDir.split('/').filter(Boolean) : [];
  const to = toFile.split('/').filter(Boolean);
  let i = 0;
  while (i < from.length && i < to.length && from[i] === to[i]) i++;
  const ups = Array(from.length - i).fill('..');
  const rest = to.slice(i);
  return [...ups, ...rest].join('/') || '.';
}

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const INLINE_LINK_RE = /(!?\[[^\]]*\]\()(<?)([^)\s>]+)(>?)((?:\s+[^)]*)?\))/g;
const REF_LINK_RE = /^(\s*\[[^\]]+\]:\s*)(<?)(\S+?)(>?)((?:\s+.*)?)$/gm;

export function runMvRef(
  markdown: string,
  options: { mdPath: string; src: string; dst: string; updateOutgoing?: boolean }
): ToolResult {
  const mdPath = normalizePosix(options.mdPath.trim());
  const src = normalizePosix(options.src.trim());
  const dst = normalizePosix(options.dst.trim());
  const updateOutgoing = options.updateOutgoing !== false;

  const oldDir = dirnamePosix(mdPath);
  const newMdPath = mdPath === src ? dst : mdPath;
  const newDir = dirnamePosix(newMdPath);
  let count = 0;

  const rewrite = (rawTarget: string): string | null => {
    if (!rawTarget || rawTarget.startsWith('#') || rawTarget.startsWith('/') || SCHEME_RE.test(rawTarget)) {
      return null;
    }
    const hashIdx = rawTarget.indexOf('#');
    const qIdx = rawTarget.indexOf('?');
    const splitAt =
      hashIdx === -1 ? qIdx : qIdx === -1 ? hashIdx : Math.min(hashIdx, qIdx);
    const pathPart = splitAt === -1 ? rawTarget : rawTarget.slice(0, splitAt);
    const suffix = splitAt === -1 ? '' : rawTarget.slice(splitAt);
    if (!pathPart) return null;

    const decoded = decodeURIComponent(pathPart);
    const resolvedOld = normalizePosix(oldDir ? `${oldDir}/${decoded}` : decoded);
    let newAbs: string | null = null;
    if (resolvedOld === src) {
      newAbs = dst;
    } else if (updateOutgoing && oldDir !== newDir) {
      newAbs = resolvedOld;
    } else {
      return null;
    }

    let rel = relativePosix(newDir, newAbs);
    if (pathPart.startsWith('./') && !rel.startsWith('.')) rel = `./${rel}`;
    if (rel.includes(' ') && pathPart.includes('%20')) rel = rel.replace(/ /g, '%20');
    const next = `${rel}${suffix}`;
    return next !== rawTarget ? next : null;
  };

  const replaceFn = (
    match: string,
    prefix: string,
    angle: string,
    target: string,
    angleEnd: string,
    rest: string
  ) => {
    const next = rewrite(target);
    if (next === null) return match;
    count++;
    return `${prefix}${angle}${next}${angleEnd}${rest}`;
  };

  const updated = markdown.replace(INLINE_LINK_RE, replaceFn).replace(REF_LINK_RE, replaceFn);
  const out = [
    `[dry-run] MOVE: ${src} -> ${dst}`,
    `[dry-run] FILE: ${mdPath} -> ${newMdPath} (${count} links rewritten)`,
    '--- REWRITTEN ---',
    ...updated.split(/\r?\n/),
  ];
  return buildResult(markdown, out, 250);
}
