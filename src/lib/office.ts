import JSZip from 'jszip';
import { parse as parseYaml } from 'yaml';
import { buildResult, type ToolResult } from './tools.ts';

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

const MAX_XML_ENTRY_BYTES = 25 * 1024 * 1024;
const MAX_XLSX_COL_INDEX = 16384;

function readZipTextLimited(entry: JSZip.JSZipObject, maxBytes = MAX_XML_ENTRY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const stream = entry.nodeStream();
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      if ('destroy' in stream && typeof stream.destroy === 'function') {
        stream.destroy();
      }
      reject(err);
    };
    stream.on('data', (chunk: Buffer | Uint8Array | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        fail(new Error(`Archive entry "${entry.name}" exceeds maximum expanded size (${Math.round(maxBytes / (1024 * 1024))} MB)`));
        return;
      }
      chunks.push(buf);
    });
    stream.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total).toString('utf8'));
    });
    stream.on('error', (err: Error) => fail(err));
  });
}

function extractTagTexts(xml: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'g');
  let out = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out += decodeXmlEntities(m[1]);
  }
  return out;
}

export async function runDocxPeek(
  data: ArrayBuffer | Uint8Array,
  filename: string,
  options: { preview?: number; maxLines?: number } = {}
): Promise<ToolResult> {
  const preview = Math.max(0, options.preview ?? 3);
  const maxLines = options.maxLines ?? 200;
  const zip = await JSZip.loadAsync(data);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    throw new Error('Invalid .docx file: missing word/document.xml');
  }
  const xml = await readZipTextLimited(docEntry);
  const tables = (xml.match(/<w:tbl(?:\s|>)/g) ?? []).length;
  const pMatches = xml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? [];

  const headings: string[] = [];
  const nonEmpty: string[] = [];

  for (const p of pMatches) {
    const text = extractTagTexts(p, 'w:t').trim();
    if (!text) continue;
    nonEmpty.push(text);
    const styleMatch = /<w:pStyle\s+[^>]*w:val="([^"]+)"/.exec(p);
    const styleVal = styleMatch?.[1] ?? '';
    const lower = styleVal.toLowerCase();
    if (lower.startsWith('heading') || lower === 'title' || lower === 'subtitle') {
      headings.push(`[${styleVal}]\t${text.slice(0, 140)}`);
    }
  }

  const out = [
    `FILE\t${filename}\tparagraphs=${nonEmpty.length}\ttables=${tables}\theadings=${headings.length}`,
    ...headings,
  ];
  if (preview > 0 && nonEmpty.length > 0) {
    out.push('--- PREVIEW ---');
    for (const pText of nonEmpty.slice(0, preview)) {
      out.push(pText.slice(0, 160));
    }
  }
  const byteSize = data instanceof ArrayBuffer ? data.byteLength : data.byteLength;
  return buildResult(byteSize, out, maxLines);
}

export async function runPptxPeek(
  data: ArrayBuffer | Uint8Array,
  filename: string,
  options: { previewChars?: number; maxLines?: number } = {}
): Promise<ToolResult> {
  const previewChars = Math.max(0, options.previewChars ?? 100);
  const maxLines = options.maxLines ?? 200;
  const zip = await JSZip.loadAsync(data);
  const slides: { num: number; name: string }[] = [];
  const slideRe = /^ppt\/slides\/slide(\d+)\.xml$/;

  zip.forEach((relativePath) => {
    const m = slideRe.exec(relativePath);
    if (m) slides.push({ num: Number(m[1]), name: relativePath });
  });
  slides.sort((a, b) => a.num - b.num);

  const out = [`FILE\t${filename}\tslides=${slides.length}`];
  for (const slide of slides) {
    const entry = zip.file(slide.name);
    if (!entry) continue;
    const xml = await readZipTextLimited(entry);
    const pMatches = xml.match(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g) ?? [];
    const texts = pMatches.map((p) => extractTagTexts(p, 'a:t').trim()).filter(Boolean);
    const title = texts[0] ? texts[0].slice(0, 100) : '(no text)';
    const rest = texts.slice(1).join(' | ');
    if (previewChars > 0 && rest) {
      const snippet = rest.length > previewChars ? `${rest.slice(0, previewChars)}...` : rest;
      out.push(`S${slide.num}\t${title}\t:: ${snippet}`);
    } else {
      out.push(`S${slide.num}\t${title}\t(blocks=${texts.length})`);
    }
  }
  const byteSize = data instanceof ArrayBuffer ? data.byteLength : data.byteLength;
  return buildResult(byteSize, out, maxLines);
}

function colLettersToIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, '');
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export async function runXlsxPeek(
  data: ArrayBuffer | Uint8Array,
  filename: string,
  options: { maxCols?: number; maxLines?: number } = {}
): Promise<ToolResult> {
  const maxCols = Math.max(1, options.maxCols ?? 15);
  const maxLines = options.maxLines ?? 200;
  const zip = await JSZip.loadAsync(data);

  const sharedStrings: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssXml = await readZipTextLimited(ssFile);
    const siMatches = ssXml.match(/<si(?:\s[^>]*)?>[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      sharedStrings.push(extractTagTexts(si, 't'));
    }
  }

  const wbFile = zip.file('xl/workbook.xml');
  const sheets: { name: string; path: string }[] = [];
  if (wbFile) {
    const wbXml = await readZipTextLimited(wbFile);
    const relsFile = zip.file('xl/_rels/workbook.xml.rels');
    const relMap = new Map<string, string>();
    if (relsFile) {
      const relsXml = await readZipTextLimited(relsFile);
      const relRe = /<Relationship\s+[^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/g;
      let rm: RegExpExecArray | null;
      while ((rm = relRe.exec(relsXml)) !== null) {
        const target = rm[2].startsWith('/') ? rm[2].slice(1) : `xl/${rm[2]}`;
        relMap.set(rm[1], target.replace(/^xl\/xl\//, 'xl/'));
      }
    }
    const sheetRe = /<sheet\s+[^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"/g;
    let sm: RegExpExecArray | null;
    while ((sm = sheetRe.exec(wbXml)) !== null) {
      const name = decodeXmlEntities(sm[1]);
      const target = relMap.get(sm[2]);
      if (target) sheets.push({ name, path: target });
    }
  }

  if (sheets.length === 0) {
    zip.forEach((rel) => {
      if (/^xl\/worksheets\/sheet\d+\.xml$/.test(rel)) {
        sheets.push({ name: rel.replace(/^.*\//, '').replace('.xml', ''), path: rel });
      }
    });
  }

  const out = [`XLSX\t${filename}\tsheets=${sheets.length}`];
  for (const sheet of sheets) {
    const sf = zip.file(sheet.path);
    if (!sf) continue;
    const xml = await readZipTextLimited(sf);
    const rowMatches = xml.match(/<row(?:\s[^>]*)?>[\s\S]*?<\/row>/g) ?? [];
    const totalRows = rowMatches.length;
    let maxColCount = 0;

    const parseRow = (rowXml: string): string[] => {
      const cells: string[] = [];
      const cellRe = /<c\s+([^>]*)>([\s\S]*?)<\/c>/g;
      let cm: RegExpExecArray | null;
      while ((cm = cellRe.exec(rowXml)) !== null) {
        const attrs = cm[1];
        const inner = cm[2];
        const rMatch = /r="([A-Z]+\d+)"/.exec(attrs);
        const tMatch = /t="([^"]+)"/.exec(attrs);
        const colIdx = rMatch ? colLettersToIndex(rMatch[1]) : cells.length;
        if (colIdx < 0 || colIdx >= MAX_XLSX_COL_INDEX) continue;
        maxColCount = Math.max(maxColCount, colIdx + 1);
        let value = '';
        if (tMatch?.[1] === 's') {
          const v = extractTagTexts(inner, 'v').trim();
          value = sharedStrings[Number(v)] ?? v;
        } else if (tMatch?.[1] === 'inlineStr') {
          value = extractTagTexts(inner, 't');
        } else {
          value = extractTagTexts(inner, 'v').trim();
        }
        if (colIdx < maxCols) {
          cells[colIdx] = value.slice(0, 25);
        }
      }
      return cells;
    };

    const header = rowMatches[0] ? parseRow(rowMatches[0]).slice(0, maxCols) : [];
    const sample = rowMatches[1] ? parseRow(rowMatches[1]).slice(0, maxCols) : null;
    const hStr = header.map((v) => v ?? '').join(', ');
    out.push(`  SHEET\t${sheet.name}\trows=${totalRows}\tcols=${maxColCount}\theader=[${hStr}]`);
    if (sample) {
      out.push(`    sample=[${sample.map((v) => v ?? '').join(', ')}]`);
    }
  }

  const byteSize = data instanceof ArrayBuffer ? data.byteLength : data.byteLength;
  return buildResult(byteSize, out, maxLines);
}

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;

function refName(obj: unknown): string {
  if (!obj || typeof obj !== 'object') return '';
  const rec = obj as Record<string, unknown>;
  if (typeof rec.$ref === 'string') return rec.$ref.split('/').pop() ?? '';
  const content = rec.content;
  if (content && typeof content === 'object') {
    for (const media of Object.values(content as Record<string, unknown>)) {
      if (media && typeof media === 'object') {
        const schema = (media as Record<string, unknown>).schema;
        if (schema && typeof schema === 'object') {
          const s = schema as Record<string, unknown>;
          if (typeof s.$ref === 'string') return s.$ref.split('/').pop() ?? '';
          if (s.type === 'array' && s.items && typeof s.items === 'object') {
            const items = s.items as Record<string, unknown>;
            if (typeof items.$ref === 'string') return `${items.$ref.split('/').pop()}[]`;
          }
          if (typeof s.type === 'string') return s.type;
        }
      }
    }
  }
  return '';
}

export function runOpenApiPeek(
  text: string,
  options: { filename?: string; filter?: string; maxLines?: number } = {}
): ToolResult {
  const filename = options.filename?.trim() || 'openapi.yaml';
  const filt = options.filter?.trim().toLowerCase() ?? '';
  const trimmed = text.trimStart();
  const data = (trimmed.startsWith('{') ? JSON.parse(trimmed) : parseYaml(text)) as Record<string, unknown>;
  const info = (data?.info && typeof data.info === 'object' ? data.info : {}) as Record<string, unknown>;
  const paths = (data?.paths && typeof data.paths === 'object' ? data.paths : {}) as Record<string, unknown>;
  const routeKeys = Object.keys(paths);

  const out = [
    `OPENAPI\t${String(info.title ?? filename)}\tv=${String(info.version ?? '?')}\tpaths=${routeKeys.length}`,
  ];

  for (const route of routeKeys) {
    const item = paths[route];
    if (!item || typeof item !== 'object') continue;
    const itemRec = item as Record<string, unknown>;
    for (const m of HTTP_METHODS) {
      const op = itemRec[m];
      if (!op || typeof op !== 'object') continue;
      const opRec = op as Record<string, unknown>;
      const summary = String(opRec.summary ?? opRec.operationId ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 60);
      if (filt && !`${m} ${route} ${summary}`.toLowerCase().includes(filt)) continue;
      const req = refName(opRec.requestBody);
      const resps =
        opRec.responses && typeof opRec.responses === 'object'
          ? (opRec.responses as Record<string, unknown>)
          : {};
      const okKey = ['200', '201', '204', 'default'].find((k) => k in resps) ?? Object.keys(resps)[0];
      const res = okKey ? refName(resps[okKey]) : '';
      out.push(`  ${m.toUpperCase()}\t${route}\treq=${req || '-'} res=${res || '-'}\t${summary}`);
    }
  }

  return buildResult(text, out, options.maxLines ?? 200);
}
