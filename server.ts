import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  runCodeOutline,
  runDiffStruct,
  runEnvPeek,
  runFoldLog,
  runMdToc,
  runMvRef,
  runPeekData,
  type PeekFormat,
} from './src/lib/tools.ts';
import { runDocxPeek, runOpenApiPeek, runPptxPeek, runXlsxPeek } from './src/lib/office.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const app = express();
app.use(express.json({ limit: '15mb' }));

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asNumber(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function wrapHandler(fn: (req: Request, res: Response) => unknown | Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected processing error';
      res.status(400).json({ error: message });
    }
  };
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'antigravity-cloud-tools',
    tools: [
      'peek-data',
      'diff-struct',
      'fold-log',
      'code-outline',
      'md-toc',
      'openapi-peek',
      'env-peek',
      'mv-ref',
      'docx-peek',
      'pptx-peek',
      'xlsx-peek',
    ],
  });
});

app.post(
  '/api/peek-data',
  wrapHandler((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const text = asString(body.text);
    const fmtRaw = asString(body.format, 'auto');
    const format: PeekFormat =
      fmtRaw === 'json' || fmtRaw === 'jsonl' || fmtRaw === 'csv' || fmtRaw === 'tsv'
        ? fmtRaw
        : 'auto';
    res.json(
      runPeekData(text, {
        format,
        maxFields: asNumber(body.maxFields, 30),
        maxDepth: asNumber(body.maxDepth, 2),
        maxLines: asNumber(body.maxLines, 200),
      })
    );
  })
);

app.post(
  '/api/diff-struct',
  wrapHandler((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const modeRaw = asString(body.mode, 'auto');
    const mode = modeRaw === 'json' || modeRaw === 'csv' ? modeRaw : 'auto';
    res.json(
      runDiffStruct(asString(body.left), asString(body.right), {
        mode,
        key: asString(body.key),
        ignoreListOrder: Boolean(body.ignoreListOrder),
        limit: asNumber(body.limit, 50),
      })
    );
  })
);

app.post(
  '/api/fold-log',
  wrapHandler((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      runFoldLog(asString(body.text), {
        limit: asNumber(body.limit, 25),
        match: asString(body.match),
        raw: Boolean(body.raw),
      })
    );
  })
);

app.post(
  '/api/code-outline',
  wrapHandler((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      runCodeOutline(asString(body.text), {
        filename: asString(body.filename, 'input.ts'),
        maxLines: asNumber(body.maxLines, 200),
      })
    );
  })
);

app.post(
  '/api/md-toc',
  wrapHandler((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      runMdToc(asString(body.text), {
        filename: asString(body.filename, 'README.md'),
        maxDepth: asNumber(body.maxDepth, 4),
        maxLines: asNumber(body.maxLines, 200),
      })
    );
  })
);

app.post(
  '/api/openapi-peek',
  wrapHandler((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      runOpenApiPeek(asString(body.text), {
        filename: asString(body.filename, 'openapi.yaml'),
        filter: asString(body.filter),
        maxLines: asNumber(body.maxLines, 200),
      })
    );
  })
);

app.post(
  '/api/env-peek',
  wrapHandler((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      runEnvPeek(asString(body.text), {
        filename: asString(body.filename, '.env'),
      })
    );
  })
);

app.post(
  '/api/mv-ref',
  wrapHandler((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      runMvRef(asString(body.text), {
        mdPath: asString(body.mdPath, 'README.md'),
        src: asString(body.src, 'docs/install.md'),
        dst: asString(body.dst, 'guides/install.md'),
        updateOutgoing: body.updateOutgoing !== false,
      })
    );
  })
);

app.post(
  '/api/office-peek',
  wrapHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const tool = asString(body.tool);
    const filename = asString(body.filename, 'document');
    const base64 = asString(body.dataBase64);
    if (!base64) {
      res.status(400).json({ error: 'Missing dataBase64 file payload' });
      return;
    }
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    const maxLines = asNumber(body.maxLines, 200);
    if (tool === 'docx-peek') {
      res.json(await runDocxPeek(bytes, filename, { preview: asNumber(body.preview, 3), maxLines }));
      return;
    }
    if (tool === 'pptx-peek') {
      res.json(await runPptxPeek(bytes, filename, { previewChars: asNumber(body.previewChars, 100), maxLines }));
      return;
    }
    if (tool === 'xlsx-peek') {
      res.json(await runXlsxPeek(bytes, filename, { maxCols: asNumber(body.maxCols, 15), maxLines }));
      return;
    }
    res.status(400).json({ error: `Unsupported office tool: ${tool}` });
  })
);

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

async function setupFrontend(): Promise<void> {
  const distDir = path.join(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');

  if (fs.existsSync(distIndex) && process.env.NODE_ENV === 'production') {
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(distIndex);
    });
    return;
  }

  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: {
      middlewareMode: true,
      hmr: false,
      allowedHosts: true,
    },
    appType: 'spa',
  });
  app.use(vite.middlewares);

  app.use(async (req: Request, res: Response, next: NextFunction) => {
    try {
      const url = req.originalUrl;
      const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8');
      const transformed = await vite.transformIndexHtml(url, html);
      res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
    } catch (err) {
      next(err);
    }
  });
}

setupFrontend()
  .then(() => {
    app.listen(PORT, HOST, () => {
      console.log(`Antigravity Cloud Tools running at http://${HOST}:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
