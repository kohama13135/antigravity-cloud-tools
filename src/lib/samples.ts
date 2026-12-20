export const SAMPLE_PEEK_JSON = JSON.stringify(
  [
    {
      id: 'job_9012',
      env: 'ubuntu-24.04',
      bundle: 'core',
      duration_ms: 2140,
      verified_sha256: true,
      bytes_saved: 482910,
      error: null,
      tools: ['uv', 'rtk', 'rg', 'fd', 'sd', 'yq', 'tokei', 'eza'],
    },
    {
      id: 'job_9013',
      env: 'debian-12',
      bundle: 'minimal',
      duration_ms: 1180,
      verified_sha256: true,
      bytes_saved: 129400,
      error: null,
      tools: ['uv', 'rtk'],
    },
    {
      id: 'job_9014',
      env: 'ubuntu-24.04',
      bundle: 'full',
      duration_ms: 3690,
      verified_sha256: false,
      bytes_saved: 812050,
      error: 'checksum skipped (--fast)',
      tools: ['uv', 'rtk', 'rg', 'fd', 'duckdb'],
    },
  ],
  null,
  2
);

export const SAMPLE_PEEK_CSV = `service,region,requests,p95_ms,error_rate,owner
auth-api,asia-east1,14820,42.3,0.01,platform
billing-worker,us-central1,4190,118.7,0.00,finance
ingest-edge,europe-west1,38910,27.1,0.04,data
search-indexer,asia-east1,9102,84.5,0.02,platform
report-cron,us-east1,320,410.2,,analytics`;

export const SAMPLE_DIFF_LEFT = JSON.stringify(
  {
    name: 'antigravity-cloud-tools',
    version: '0.1.0',
    modes: ['minimal', 'core', 'full'],
    defaults: {
      verify_sha256: true,
      max_lines: 200,
      bundle_tag: 'bundles-v1',
    },
  },
  null,
  2
);

export const SAMPLE_DIFF_RIGHT = JSON.stringify(
  {
    name: 'antigravity-cloud-tools',
    version: '0.2.0',
    modes: ['minimal', 'slim', 'core', 'full'],
    defaults: {
      verify_sha256: true,
      max_lines: 180,
      bundle_tag: 'bundles-latest',
      prefer_zstd: true,
    },
  },
  null,
  2
);

export const SAMPLE_FOLD_LOG = `2026-12-19T06:10:01.104Z INFO req=f47ac10b-58cc-4372-a567-0e02b2c3d479 fetched bundle in 412 ms (status 200)
2026-12-19T06:10:02.419Z INFO req=119ac20c-81aa-4110-b220-1a09b8c7d102 fetched bundle in 398 ms (status 200)
2026-12-19T06:10:03.002Z WARN retrying upstream download attempt 1 of 3 at 0x7fffa12c
2026-12-19T06:10:03.920Z INFO req=901bc30d-21ff-4e11-a331-2f08a1d3e944 fetched bundle in 405 ms (status 200)
2026-12-19T06:10:04.115Z WARN retrying upstream download attempt 2 of 3 at 0x7fffa18f
2026-12-19T06:10:05.331Z ERROR timeout connecting to mirror 10.0.4.12 after 5000 ms
2026-12-19T06:10:06.102Z INFO req=628dc40e-33ee-4982-8441-5c02b7e1a211 fetched bundle in 420 ms (status 200)
2026-12-19T06:10:07.882Z ERROR timeout connecting to mirror 10.0.4.19 after 5000 ms
2026-12-19T06:10:08.504Z INFO req=881ef50f-77dd-4221-9551-9a01c3d4b812 fetched bundle in 391 ms (status 200)
2026-12-19T06:10:09.001Z INFO req=445ab60a-99cc-4331-8661-7b02d4e5c923 fetched bundle in 415 ms (status 200)`;

export const SAMPLE_CODE_OUTLINE = `export interface BundleManifest {
  tag: string;
  arch: 'x86_64';
  files: string[];
}

export class BundleInstaller {
  private readonly binDir: string;

  constructor(binDir: string) {
    this.binDir = binDir;
  }

  async verifyChecksum(filePath: string, expectedSha: string): Promise<boolean> {
    return filePath.length > 0 && expectedSha.length === 64;
  }
}

export function resolveModeTools(mode: 'minimal' | 'slim' | 'core' | 'full'): string[] {
  if (mode === 'minimal') return ['uv', 'rtk'];
  if (mode === 'slim') return ['rtk', 'rg', 'fd', 'tokei', 'eza'];
  return ['uv', 'rtk', 'rg', 'fd', 'sd', 'yq', 'tokei', 'eza', 'mdq', 'htmlq', 'difft', 'ast-grep', 'ruff'];
}`;

export const SAMPLE_MD_TOC = `# antigravity-cloud-tools

Token-efficient CLI toolkit designed for ephemeral Linux x86_64 cloud VMs.

## Quick Start

\`\`\`bash
# Example comment inside a fenced code block (must be ignored by md-toc)
curl -fsSL https://example.com/install.sh | bash -s -- --core
\`\`\`

### Linux x86_64

Install prebuilt binaries into ~/.local/bin.

### Windows PowerShell

Sync custom Python commands into %USERPROFILE%\\.local\\bin.

## Included Custom Tools

### ai-kit

- peek-data
- diff-struct
- fold-log

### bin helpers

- code-outline
- md-toc
- openapi-peek

## Releases & CI

Automated bundle rebuilds run weekly.`;

export const SAMPLE_OPENAPI = `openapi: 3.1.0
info:
  title: Antigravity Cloud Tools API
  version: 0.1.0
paths:
  /api/peek-data:
    post:
      summary: Summarize JSON, JSONL, CSV, or TSV schema
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/PeekRequest'
      responses:
        '200':
          description: Compact summary output
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ToolResult'
  /api/diff-struct:
    post:
      summary: Semantic diff for JSON or CSV payloads
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/DiffRequest'
      responses:
        '200':
          description: Structural diff lines
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ToolResult'
  /api/fold-log:
    post:
      summary: Deduplicate noisy logs and rank patterns
      responses:
        '200':
          description: Folded log counts
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ToolResult'
  /api/health:
    get:
      summary: Server readiness probe
      responses:
        '200':
          description: OK
          content:
            application/json:
              schema:
                type: object`;

export const SAMPLE_ENV = `# Runtime environment configuration
PORT=3000
GITHUB_TOKEN=ghp_exampleMaskedValue12345
CURL_USER_AGENT="antigravity-cloud/1.0"
BIN_DIR=
export SKILL_DIR="$HOME/.agents/skills/cloud-token-tools"`;

export const SAMPLE_MV_REF = `# Documentation Index

See the [installation guide](./docs/install.md) for Linux flags and [Windows notes](./docs/install.md#windows).
Also check the [CLI overview](docs/tools.md) and [external docs](https://example.com/reference).

[install-ref]: ./docs/install.md`;
