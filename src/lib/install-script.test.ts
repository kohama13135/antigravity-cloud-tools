import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile, execFileSync } from 'node:child_process';

const INSTALL_SH = path.resolve(process.cwd(), 'install.sh');

interface MockRequestLog {
  method: string;
  url: string;
  timestamp: number;
}

type RouteHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
) => void;

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeFakeExecutable(name: string, versionText: string): string {
  return `#!/usr/bin/env bash\necho "${name} ${versionText}"\n`;
}

function makeTarGz(files: Record<string, { content: string; mode?: number }>): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tar-build-'));
  try {
    for (const [relPath, spec] of Object.entries(files)) {
      const full = path.join(dir, relPath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, spec.content, 'utf8');
      if (spec.mode !== undefined) {
        fs.chmodSync(full, spec.mode);
      }
    }
    const outPath = path.join(os.tmpdir(), `archive-${crypto.randomUUID()}.tar.gz`);
    try {
      execFileSync('tar', ['-czf', outPath, '-C', dir, '.']);
      return fs.readFileSync(outPath);
    } finally {
      fs.rmSync(outPath, { force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function startMockServer(
  routes: Record<string, RouteHandler>,
): Promise<{
  baseUrl: string;
  logs: MockRequestLog[];
  close: () => Promise<void>;
}> {
  const logs: MockRequestLog[] = [];
  const server = http.createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    const method = req.method ?? 'GET';
    logs.push({ method, url: reqUrl, timestamp: Date.now() });
    const handler = routes[`${method} ${reqUrl}`] ?? routes[reqUrl];
    if (handler) {
      handler(req, res);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    logs,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function runInstall(
  args: string[],
  envOverrides: Record<string, string>,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    execFile(
      'bash',
      [INSTALL_SH, ...args],
      {
        env: {
          ...process.env,
          NO_RC: '1',
          ...envOverrides,
        },
        encoding: 'utf8',
        timeout: 15000,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: 0 });
          return;
        }
        const code = typeof err.code === 'number' ? err.code : 1;
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: code });
      },
    );
  });
}

function makeAiKitFiles(prefix: string): Record<string, { content: string; mode?: number }> {
  return {
    [`${prefix}/__init__.py`]: { content: '' },
    [`${prefix}/peek_data.py`]: {
      content: 'def main():\n    print("peek-data 1.0.0")\n    return 0\n',
    },
    [`${prefix}/diff_struct.py`]: {
      content: 'def main():\n    print("diff-struct 1.0.0")\n    return 0\n',
    },
    [`${prefix}/fold_log.py`]: {
      content: 'def main():\n    print("fold-log 1.0.0")\n    return 0\n',
    },
  };
}

test('install.sh passes bash -n syntax check', () => {
  execFileSync('bash', ['-n', INSTALL_SH], { stdio: 'pipe' });
});

test('x86_64 prebuilt bundle: 1-pass streaming download + SHA256 verify + atomic staging + idempotent skip', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-x86-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const skillDir = path.join(tmpHome, '.agents', 'skills', 'cloud-token-tools');

  const bundleTar = makeTarGz({
    uv: { content: makeFakeExecutable('uv', '0.6.0'), mode: 0o755 },
    rtk: { content: makeFakeExecutable('rtk', '0.10.0'), mode: 0o755 },
    'code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('.bundle-meta/ai_kit'),
    '.bundle-meta/SKILL.md': { content: '# Test Skill\n' },
  });
  // Append 16KB of trailing gzip-like padding bytes? No, keep valid gzip with extra zero padding
  // to confirm full-body SHA256 matches even with stream extraction.
  const bundleHash = sha256Hex(bundleTar);
  const sumsText = `${bundleHash}  minimal-linux-x86_64.tar.gz\n`;

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/SHA256SUMS.txt': (
      _req,
      res,
    ) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(sumsText);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/minimal-linux-x86_64.tar.gz':
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/gzip' });
        res.end(bundleTar);
      },
  });

  try {
    const res = await runInstall(['--minimal', '--with-skill'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      SKILL_DIR: skillDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    assert.match(res.stdout, /antigravity-cloud-tools \(minimal, linux-x86_64\) installed/);

    // Verify all binaries and ai-kit wrappers work
    assert.equal(
      execFileSync(path.join(binDir, 'uv'), ['--version'], { encoding: 'utf8' }).trim(),
      'uv 0.6.0',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'peek-data'), [], { encoding: 'utf8' }).trim(),
      'peek-data 1.0.0',
    );
    assert.equal(fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8'), '# Test Skill\n');
    assert.equal(fs.readFileSync(path.join(binDir, '.installed-mode'), 'utf8').trim(), 'minimal');

    // No leftover staging or .bundle-meta directories
    const entries = fs.readdirSync(binDir);
    assert.equal(entries.some((e) => e.startsWith('.staging.')), false);
    assert.equal(entries.includes('.bundle-meta'), false);

    // Default re-run (UPDATE_EXISTING=1): checks upstream tags without reinstalling up-to-date tools
    const res2 = await runInstall(['--minimal', '--with-skill'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      SKILL_DIR: skillDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res2.exitCode, 0);
    assert.match(res2.stdout, /synced in .* \(\+0 added, \^0 updated, 2 up-to-date\)/);

    // Explicit --no-update fast-skip: zero new HTTP requests, prints already installed
    const reqCountBeforeSkip = srv.logs.length;
    const res3 = await runInstall(['--minimal', '--with-skill', '--no-update'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      SKILL_DIR: skillDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res3.exitCode, 0);
    assert.match(res3.stdout, /already installed/);
    assert.equal(srv.logs.length, reqCountBeforeSkip);

    // --check reports OK
    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
    });
    assert.equal(checkRes.exitCode, 0);
    assert.match(checkRes.stdout, /INSTALLED_MODE=minimal/);
    assert.match(checkRes.stdout, /OK\tuv\s+/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('x86_64 prebuilt bundle: SHA256 mismatch aborts staging atomically and falls back cleanly', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-badsha-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const tamperedBundle = makeTarGz({
    uv: { content: makeFakeExecutable('uv', 'TAMPERED'), mode: 0o755 },
    'evil-binary': { content: makeFakeExecutable('evil', '9.9.9'), mode: 0o755 },
  });
  const goodUvTar = makeTarGz({
    'uv-x86_64-unknown-linux-musl/uv': { content: makeFakeExecutable('uv', '0.6.1-upstream'), mode: 0o755 },
  });
  const goodRtkTar = makeTarGz({
    rtk: { content: makeFakeExecutable('rtk', '0.10.1-upstream'), mode: 0o755 },
  });
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/SHA256SUMS.txt': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(`${'0'.repeat(64)}  minimal-linux-x86_64.tar.gz\n`);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/minimal-linux-x86_64.tar.gz':
      (_req, res) => {
        res.writeHead(200);
        res.end(tamperedBundle);
      },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(
        [
          `linux-x86_64\tuv\t${srv.baseUrl}/assets/uv.tar.gz`,
          `linux-x86_64\trtk\t${srv.baseUrl}/assets/rtk.tar.gz`,
        ].join('\n') + '\n',
      );
    },
    '/assets/uv.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(goodUvTar);
    },
    '/assets/rtk.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(goodRtkTar);
    },
  });

  try {
    const res = await runInstall(['--minimal'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    // Tampered file must NEVER leak into BIN_DIR
    assert.equal(fs.existsSync(path.join(binDir, 'evil-binary')), false);
    // Upstream fallback succeeded
    assert.equal(
      execFileSync(path.join(binDir, 'uv'), ['--version'], { encoding: 'utf8' }).trim(),
      'uv 0.6.1-upstream',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'rtk'), ['--version'], { encoding: 'utf8' }).trim(),
      'rtk 0.10.1-upstream',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'peek-data'), [], { encoding: 'utf8' }).trim(),
      'peek-data 1.0.0',
    );
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('fallback/--only uses 1-RTT HEAD Location tag resolution (never GETs release HTML page) and ai-kit.tar.gz', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-head-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const rgTar = makeTarGz({
    'ripgrep-14.1.1-x86_64-unknown-linux-musl/rg': {
      content: makeFakeExecutable('rg', '14.1.1'),
      mode: 0o755,
    },
  });
  // Repo archive WITHOUT packages/ai-kit to test lightweight ai-kit.tar.gz fallback
  const repoTar = makeTarGz({
    'repo-main/bin/code-outline': {
      content: makeFakeExecutable('code-outline', '1.0.0'),
      mode: 0o755,
    },
  });
  const aiKitTar = makeTarGz(makeAiKitFiles('ai_kit'));

  let fetchedReleaseHtmlPage = false;
  let fetchedSlimBundleForMeta = false;

  const srv = await startMockServer({
    'HEAD /BurntSushi/ripgrep/releases/latest': (_req, res) => {
      res.writeHead(302, { Location: '/BurntSushi/ripgrep/releases/tag/14.1.1' });
      res.end();
    },
    'GET /BurntSushi/ripgrep/releases/tag/14.1.1': (_req, res) => {
      fetchedReleaseHtmlPage = true;
      res.writeHead(500);
      res.end('Should never GET full release HTML page');
    },
    'GET /BurntSushi/ripgrep/releases/expanded_assets/14.1.1': (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(
        '<a href="/BurntSushi/ripgrep/releases/download/14.1.1/ripgrep-14.1.1-x86_64-unknown-linux-musl.tar.gz">rg</a>',
      );
    },
    'GET /BurntSushi/ripgrep/releases/download/14.1.1/ripgrep-14.1.1-x86_64-unknown-linux-musl.tar.gz':
      (_req, res) => {
        res.writeHead(200);
        res.end(rgTar);
      },
    'GET /kohama13135/antigravity-cloud-tools/archive/main.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(repoTar);
    },
    'GET /kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/ai-kit.tar.gz': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(aiKitTar);
    },
    'GET /kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/slim-linux-x86_64.tar.gz':
      (_req, res) => {
        fetchedSlimBundleForMeta = true;
        res.writeHead(500);
        res.end('Should not fetch slim bundle when ai-kit.tar.gz exists');
      },
  });

  try {
    const res = await runInstall(['--only', 'rg'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(fetchedReleaseHtmlPage, false, 'Must use HEAD Location without GETing tag HTML');
    assert.equal(fetchedSlimBundleForMeta, false, 'Must prefer lightweight ai-kit.tar.gz');
    assert.equal(
      srv.logs.some((l) => l.method === 'HEAD' && l.url === '/BurntSushi/ripgrep/releases/latest'),
      true,
    );
    assert.equal(
      execFileSync(path.join(binDir, 'rg'), ['--version'], { encoding: 'utf8' }).trim(),
      'rg 14.1.1',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'peek-data'), [], { encoding: 'utf8' }).trim(),
      'peek-data 1.0.0',
    );
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('urls.tsv manifest skips GitHub release lookup and falls back cleanly on stale manifest URL', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-manifest-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const rgTar = makeTarGz({
    rg: { content: makeFakeExecutable('rg', '14.1.1-direct'), mode: 0o755 },
  });
  const fdTar = makeTarGz({
    fd: { content: makeFakeExecutable('fd', '10.2.0-fallback'), mode: 0o755 },
  });
  const customTar = makeTarGz({
    'bin/git-brief': { content: makeFakeExecutable('git-brief', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(
        [
          `linux-x86_64\trg\t${srv.baseUrl}/direct/rg.tar.gz`,
          `linux-x86_64\tfd\t${srv.baseUrl}/direct/stale-fd.tar.gz`,
        ].join('\n') + '\n',
      );
    },
    '/direct/rg.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(rgTar);
    },
    'HEAD /sharkdp/fd/releases/latest': (_req, res) => {
      res.writeHead(302, { Location: '/sharkdp/fd/releases/tag/v10.2.0' });
      res.end();
    },
    'GET /sharkdp/fd/releases/expanded_assets/v10.2.0': (_req, res) => {
      res.writeHead(200);
      res.end(
        '<a href="/sharkdp/fd/releases/download/v10.2.0/fd-v10.2.0-x86_64-unknown-linux-musl.tar.gz">fd</a>',
      );
    },
    'GET /sharkdp/fd/releases/download/v10.2.0/fd-v10.2.0-x86_64-unknown-linux-musl.tar.gz': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(fdTar);
    },
  });

  try {
    const res = await runInstall(['--only', 'rg,fd'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    // rg never hit /BurntSushi/ripgrep/releases/latest
    assert.equal(
      srv.logs.some((l) => l.url.includes('/BurntSushi/ripgrep/')),
      false,
    );
    assert.equal(
      execFileSync(path.join(binDir, 'rg'), ['--version'], { encoding: 'utf8' }).trim(),
      'rg 14.1.1-direct',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'fd'), ['--version'], { encoding: 'utf8' }).trim(),
      'fd 10.2.0-fallback',
    );
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('Android aarch64: single batched apt-cache call + overlapped pkg install & GitHub downloads + $PREFIX/bin symlinks', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-android-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const prefixDir = path.join(tmpHome, 'usr');
  const prefixBin = path.join(prefixDir, 'bin');
  const shimDir = path.join(tmpHome, 'shims');
  const aptCallsLog = path.join(tmpHome, 'apt_calls.log');
  const pkgTimingLog = path.join(tmpHome, 'pkg_timing.log');
  fs.mkdirSync(prefixBin, { recursive: true });
  fs.mkdirSync(shimDir, { recursive: true });

  // Mock uname -> aarch64 Android
  fs.writeFileSync(
    path.join(shimDir, 'uname'),
    `#!/usr/bin/env bash
case "$1" in
  -m) echo "aarch64" ;;
  -o) echo "Android" ;;
  *) /usr/bin/uname "$@" ;;
esac
`,
    { mode: 0o755 },
  );

  // Mock apt-cache -> logs each invocation and reports ripgrep, fd, tokei, eza as available
  fs.writeFileSync(
    path.join(shimDir, 'apt-cache'),
    `#!/usr/bin/env bash
echo "$*" >> "${aptCallsLog}"
if [ "$1" = "show" ]; then
  shift
  for p in "$@"; do
    case "$p" in
      ripgrep|fd|tokei|eza) echo "Package: $p" ;;
    esac
  done
fi
`,
    { mode: 0o755 },
  );

  // Mock pkg -> sleeps 400ms to prove GitHub downloads overlap with pkg install, then installs binaries into $PREFIX/bin
  fs.writeFileSync(
    path.join(shimDir, 'pkg'),
    `#!/usr/bin/env bash
if [ "$1" = "install" ]; then
  node -e 'console.log("START " + Date.now())' >> "${pkgTimingLog}"
  sleep 0.4
  shift
  for p in "$@"; do
    [ "$p" = "-y" ] && continue
    cmd="$p"
    [ "$p" = "ripgrep" ] && cmd="rg"
    printf '#!/usr/bin/env bash\\necho "%s pkg-android"\\n' "$cmd" > "${prefixBin}/$cmd"
    chmod +x "${prefixBin}/$cmd"
  done
  node -e 'console.log("END " + Date.now())' >> "${pkgTimingLog}"
fi
`,
    { mode: 0o755 },
  );

  const rtkTar = makeTarGz({
    rtk: { content: makeFakeExecutable('rtk', '0.10.0-musl'), mode: 0o755 },
  });
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(`android-aarch64\trtk\t${srv.baseUrl}/assets/rtk-arm64.tar.gz\n`);
    },
    '/assets/rtk-arm64.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(rtkTar);
    },
  });

  try {
    const res = await runInstall(['--slim'], {
      HOME: tmpHome,
      PREFIX: prefixDir,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${prefixBin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);

    // 1. apt-cache was called ONCE (batched), not once per tool!
    const aptCalls = fs
      .readFileSync(aptCallsLog, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean);
    assert.equal(aptCalls.length, 1, `Expected 1 batched apt-cache call, got ${aptCalls.length}`);

    // 2. Verify GitHub rtk download ran OVERLAPPED before pkg install finished!
    const timingLines = fs.readFileSync(pkgTimingLog, 'utf8').trim().split('\n');
    const pkgEndMs = Number(timingLines.find((l) => l.startsWith('END '))?.split(' ')[1]);
    const rtkLog = srv.logs.find((l) => l.url === '/assets/rtk-arm64.tar.gz');
    assert(rtkLog, 'Expected rtk musl download');
    assert(
      rtkLog.timestamp < pkgEndMs,
      `Expected rtk download (${rtkLog.timestamp}) to run overlapped before pkg finished (${pkgEndMs})`,
    );

    // 3. Verify pkg binaries, musl rtk, custom helpers, and $PREFIX/bin symlinks
    assert.equal(
      execFileSync(path.join(prefixBin, 'rg'), ['--version'], { encoding: 'utf8' }).trim(),
      'rg pkg-android',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'rtk'), ['--version'], { encoding: 'utf8' }).trim(),
      'rtk 0.10.0-musl',
    );
    // rtk and peek-data symlinked into $PREFIX/bin; rg from pkg NOT overwritten by symlink
    assert.equal(fs.lstatSync(path.join(prefixBin, 'rtk')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(prefixBin, 'peek-data')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(prefixBin, 'rg')).isSymbolicLink(), false);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('x86_64 --fast (--no-verify) skips SHA256SUMS.txt and streams directly into BIN_DIR', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-fast-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const bundleTar = makeTarGz({
    uv: { content: makeFakeExecutable('uv', '0.6.0-fast'), mode: 0o755 },
    rtk: { content: makeFakeExecutable('rtk', '0.10.0-fast'), mode: 0o755 },
    ...makeAiKitFiles('.bundle-meta/ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/minimal-linux-x86_64.tar.gz':
      (_req, res) => {
        res.writeHead(200);
        res.end(bundleTar);
      },
  });

  try {
    const res = await runInstall(['--minimal', '--fast'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    // SHA256SUMS.txt must NOT be requested in --fast mode
    assert.equal(
      srv.logs.some((l) => l.url.includes('SHA256SUMS.txt')),
      false,
    );
    assert.equal(
      execFileSync(path.join(binDir, 'uv'), ['--version'], { encoding: 'utf8' }).trim(),
      'uv 0.6.0-fast',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'peek-data'), [], { encoding: 'utf8' }).trim(),
      'peek-data 1.0.0',
    );
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('linux-aarch64 auto-uses prebuilt bundle when advertised in SHA256SUMS.txt', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-arm64-bundle-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const shimDir = path.join(tmpHome, 'shims');
  fs.mkdirSync(shimDir, { recursive: true });

  fs.writeFileSync(
    path.join(shimDir, 'uname'),
    `#!/usr/bin/env bash
case "$1" in
  -m) echo "aarch64" ;;
  -o) echo "GNU/Linux" ;;
  *) /usr/bin/uname "$@" ;;
esac
`,
    { mode: 0o755 },
  );

  const armBundle = makeTarGz({
    uv: { content: makeFakeExecutable('uv', '0.6.0-arm64-bundle'), mode: 0o755 },
    rtk: { content: makeFakeExecutable('rtk', '0.10.0-arm64-bundle'), mode: 0o755 },
    ...makeAiKitFiles('.bundle-meta/ai_kit'),
  });
  const armHash = sha256Hex(armBundle);

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/SHA256SUMS.txt': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(`${armHash}  minimal-linux-aarch64.tar.gz\n`);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/minimal-linux-aarch64.tar.gz':
      (_req, res) => {
        res.writeHead(200);
        res.end(armBundle);
      },
  });

  try {
    const res = await runInstall(['--minimal'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    assert.match(res.stdout, /antigravity-cloud-tools \(minimal, linux-aarch64\) installed/);
    // Should fetch ONLY SHA256SUMS.txt + minimal-linux-aarch64.tar.gz (2 requests total, zero upstream calls!)
    assert.equal(srv.logs.length, 2, `Expected 2 HTTP requests, got ${srv.logs.length}`);
    assert.equal(
      execFileSync(path.join(binDir, 'uv'), ['--version'], { encoding: 'utf8' }).trim(),
      'uv 0.6.0-arm64-bundle',
    );
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

function makeZip(files: Record<string, { content: string; mode?: number }>): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-build-'));
  const outPath = path.join(os.tmpdir(), `archive-${crypto.randomUUID()}.zip`);
  try {
    for (const [relPath, spec] of Object.entries(files)) {
      const full = path.join(dir, relPath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, spec.content, 'utf8');
      if (spec.mode !== undefined) {
        fs.chmodSync(full, spec.mode);
      }
    }
    execFileSync(
      'python3',
      [
        '-c',
        `import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as zf:
    for root, _, names in os.walk(src):
        for n in names:
            full = os.path.join(root, n)
            rel = os.path.relpath(full, src)
            zf.write(full, rel)
`,
        dir,
        outPath,
      ],
      { stdio: 'pipe' },
    );
    return fs.readFileSync(outPath);
  } finally {
    fs.rmSync(outPath, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('x86_64 Android dev tools: xq, jq, adb/fastboot platform-tools, ktlint, bundletool, apktool, jadx, uber-apk-signer', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-anddev-x86-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const xqTar = makeTarGz({
    xq: { content: makeFakeExecutable('xq', '1.5.1'), mode: 0o755 },
  });
  const platformToolsZip = makeZip({
    'platform-tools/adb': { content: makeFakeExecutable('adb', '35.0.2'), mode: 0o755 },
    'platform-tools/fastboot': { content: makeFakeExecutable('fastboot', '35.0.2'), mode: 0o755 },
  });
  const jadxZip = makeZip({
    'bin/jadx': { content: makeFakeExecutable('jadx', '1.5.2'), mode: 0o755 },
    'lib/jadx-core.jar': { content: 'FAKEJAR' },
  });
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(
        [
          `linux-x86_64\tjq\t${srv.baseUrl}/assets/jq-linux-amd64`,
          `linux-x86_64\txq\t${srv.baseUrl}/assets/xq.tar.gz`,
          `linux-x86_64\tadb\t${srv.baseUrl}/assets/platform-tools.zip`,
          `linux-x86_64\tktlint\t${srv.baseUrl}/assets/ktlint`,
          `linux-x86_64\tbundletool\t${srv.baseUrl}/assets/bundletool.jar`,
          `linux-x86_64\tapktool\t${srv.baseUrl}/assets/apktool.jar`,
          `linux-x86_64\tjadx\t${srv.baseUrl}/assets/jadx.zip`,
          `linux-x86_64\tuber-apk-signer\t${srv.baseUrl}/assets/uber-apk-signer.jar`,
        ].join('\n') + '\n',
      );
    },
    '/assets/jq-linux-amd64': (_req, res) => {
      res.writeHead(200);
      res.end(makeFakeExecutable('jq', '1.8.1'));
    },
    '/assets/xq.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(xqTar);
    },
    '/assets/platform-tools.zip': (_req, res) => {
      res.writeHead(200);
      res.end(platformToolsZip);
    },
    '/assets/ktlint': (_req, res) => {
      res.writeHead(200);
      res.end(makeFakeExecutable('ktlint', '1.5.0'));
    },
    '/assets/bundletool.jar': (_req, res) => {
      res.writeHead(200);
      res.end('FAKE_BUNDLETOOL_JAR');
    },
    '/assets/apktool.jar': (_req, res) => {
      res.writeHead(200);
      res.end('FAKE_APKTOOL_JAR');
    },
    '/assets/jadx.zip': (_req, res) => {
      res.writeHead(200);
      res.end(jadxZip);
    },
    '/assets/uber-apk-signer.jar': (_req, res) => {
      res.writeHead(200);
      res.end('FAKE_UBER_SIGNER_JAR');
    },
  });

  try {
    const res = await runInstall(
      ['--only', 'jq,xq,adb,ktlint,bundletool,apktool,jadx,uber-apk-signer'],
      {
        HOME: tmpHome,
        BIN_DIR: binDir,
        LIB_DIR: libDir,
        GITHUB_BASE: srv.baseUrl,
        GITHUB_API_BASE: srv.baseUrl,
      },
    );
    assert.equal(res.exitCode, 0, res.stderr);

    assert.equal(
      execFileSync(path.join(binDir, 'jq'), ['--version'], { encoding: 'utf8' }).trim(),
      'jq 1.8.1',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'xq'), ['--version'], { encoding: 'utf8' }).trim(),
      'xq 1.5.1',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'adb'), ['--version'], { encoding: 'utf8' }).trim(),
      'adb 35.0.2',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'fastboot'), ['--version'], { encoding: 'utf8' }).trim(),
      'fastboot 35.0.2',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'ktlint'), ['--version'], { encoding: 'utf8' }).trim(),
      'ktlint 1.5.0',
    );
    assert.equal(
      execFileSync(path.join(binDir, 'jadx'), ['--version'], { encoding: 'utf8' }).trim(),
      'jadx 1.5.2',
    );
    // JAR wrappers and underlying JAR archives installed
    for (const jarCmd of ['bundletool', 'apktool', 'uber-apk-signer']) {
      assert.equal(fs.existsSync(path.join(binDir, jarCmd)), true, `missing ${jarCmd} wrapper`);
      assert.equal(
        fs.existsSync(path.join(tmpHome, '.local', 'lib', 'jars', `${jarCmd}.jar`)),
        true,
        `missing ${jarCmd}.jar`,
      );
    }

    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
    });
    assert.equal(checkRes.exitCode, 0);
    assert.match(checkRes.stdout, /OK\txq\s+/);
    assert.match(checkRes.stdout, /OK\tadb\s+/);
    assert.match(checkRes.stdout, /OK\tbundletool\s+/);
    assert.match(checkRes.stdout, /OK\tjadx\s+/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('Android aarch64 --android-dev installs native Termux Android SDK packages (android-tools, aapt2, apksigner, sqlite) + xq + JVM wrappers', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-anddev-arm-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const prefixDir = path.join(tmpHome, 'usr');
  const prefixBin = path.join(prefixDir, 'bin');
  const shimDir = path.join(tmpHome, 'shims');
  const pkgInstalledLog = path.join(tmpHome, 'pkg_installed.log');
  fs.mkdirSync(prefixBin, { recursive: true });
  fs.mkdirSync(shimDir, { recursive: true });

  fs.writeFileSync(
    path.join(shimDir, 'uname'),
    `#!/usr/bin/env bash
case "$1" in
  -m) echo "aarch64" ;;
  -o) echo "Android" ;;
  *) /usr/bin/uname "$@" ;;
esac
`,
    { mode: 0o755 },
  );

  fs.writeFileSync(
    path.join(shimDir, 'apt-cache'),
    `#!/usr/bin/env bash
if [ "$1" = "show" ]; then
  shift
  for p in "$@"; do
    case "$p" in
      ripgrep|fd|tokei|eza|uv|sd|yq|jq|difftastic|ast-grep|ruff|hyperfine|bat|git-delta|android-tools|aapt2|apksigner|sqlite)
        echo "Package: $p"
        ;;
    esac
  done
fi
`,
    { mode: 0o755 },
  );

  fs.writeFileSync(
    path.join(shimDir, 'pkg'),
    `#!/usr/bin/env bash
if [ "$1" = "install" ]; then
  shift
  for p in "$@"; do
    [ "$p" = "-y" ] && continue
    echo "$p" >> "${pkgInstalledLog}"
    cmd="$p"
    case "$p" in
      ripgrep) cmd="rg" ;;
      difftastic) cmd="difft" ;;
      git-delta) cmd="delta" ;;
      android-tools) cmd="adb" ;;
      sqlite) cmd="sqlite3" ;;
    esac
    printf '#!/usr/bin/env bash\\necho "%s pkg-android"\\n' "$cmd" > "${prefixBin}/$cmd"
    chmod +x "${prefixBin}/$cmd"
  done
fi
`,
    { mode: 0o755 },
  );

  const rtkTar = makeTarGz({
    rtk: { content: makeFakeExecutable('rtk', '0.10.0-musl'), mode: 0o755 },
  });
  const xqTar = makeTarGz({
    xq: { content: makeFakeExecutable('xq', '1.5.1-arm64'), mode: 0o755 },
  });
  const jadxZip = makeZip({
    'bin/jadx': { content: makeFakeExecutable('jadx', '1.5.2'), mode: 0o755 },
  });
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (
      _req,
      res,
    ) => {
      res.writeHead(200);
      res.end(
        [
          `android-aarch64\trtk\t${srv.baseUrl}/assets/rtk.tar.gz`,
          `android-aarch64\txq\t${srv.baseUrl}/assets/xq.tar.gz`,
          `android-aarch64\tktlint\t${srv.baseUrl}/assets/ktlint`,
          `android-aarch64\tbundletool\t${srv.baseUrl}/assets/bundletool.jar`,
          `android-aarch64\tapktool\t${srv.baseUrl}/assets/apktool.jar`,
          `android-aarch64\tjadx\t${srv.baseUrl}/assets/jadx.zip`,
          `android-aarch64\tuber-apk-signer\t${srv.baseUrl}/assets/uber-apk-signer.jar`,
        ].join('\n') + '\n',
      );
    },
    '/assets/rtk.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(rtkTar);
    },
    '/assets/xq.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(xqTar);
    },
    '/assets/ktlint': (_req, res) => {
      res.writeHead(200);
      res.end(makeFakeExecutable('ktlint', '1.5.0'));
    },
    '/assets/bundletool.jar': (_req, res) => {
      res.writeHead(200);
      res.end('FAKE_BUNDLETOOL_JAR');
    },
    '/assets/apktool.jar': (_req, res) => {
      res.writeHead(200);
      res.end('FAKE_APKTOOL_JAR');
    },
    '/assets/jadx.zip': (_req, res) => {
      res.writeHead(200);
      res.end(jadxZip);
    },
    '/assets/uber-apk-signer.jar': (_req, res) => {
      res.writeHead(200);
      res.end('FAKE_UBER_SIGNER_JAR');
    },
  });

  try {
    const res = await runInstall(['--android-dev'], {
      HOME: tmpHome,
      PREFIX: prefixDir,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${prefixBin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    assert.match(res.stdout, /antigravity-cloud-tools \(android-dev, android-aarch64\) installed/);

    const installedPkgs = fs.readFileSync(pkgInstalledLog, 'utf8').trim().split('\n');
    for (const expectedPkg of ['android-tools', 'aapt2', 'apksigner', 'sqlite', 'jq', 'hyperfine', 'bat', 'git-delta']) {
      assert.equal(installedPkgs.includes(expectedPkg), true, `expected pkg ${expectedPkg}`);
    }
    // Non-pkg Android dev tools downloaded & symlinked into $PREFIX/bin
    assert.equal(
      execFileSync(path.join(prefixBin, 'xq'), ['--version'], { encoding: 'utf8' }).trim(),
      'xq 1.5.1-arm64',
    );
    assert.equal(fs.lstatSync(path.join(prefixBin, 'bundletool')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(prefixBin, 'apktool')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(prefixBin, 'jadx')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(prefixBin, 'uber-apk-signer')).isSymbolicLink(), true);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('x86_64 full-tier utility toolbox: mlr, ouch, fx, xh, websocat, gh, lazygit, gitleaks, gdu (gdu_linux_amd64), btm, fzf, tldr, age (+age-keygen), sops, step, mkcert', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-toolbox-x86-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const mlrTar = makeTarGz({ 'miller-6.13/mlr': { content: makeFakeExecutable('mlr', '6.13.0'), mode: 0o755 } });
  const ouchTar = makeTarGz({ 'ouch-x86_64/ouch': { content: makeFakeExecutable('ouch', '0.6.1'), mode: 0o755 } });
  const xhTar = makeTarGz({ 'xh-0.24/xh': { content: makeFakeExecutable('xh', '0.24.0'), mode: 0o755 } });
  const ghTar = makeTarGz({ 'gh_2.67/bin/gh': { content: makeFakeExecutable('gh', '2.67.0'), mode: 0o755 } });
  const lazygitTar = makeTarGz({ lazygit: { content: makeFakeExecutable('lazygit', '0.47.0'), mode: 0o755 } });
  const gitleaksTar = makeTarGz({ gitleaks: { content: makeFakeExecutable('gitleaks', '8.24.0'), mode: 0o755 } });
  const gduTar = makeTarGz({ gdu_linux_amd64: { content: makeFakeExecutable('gdu', '5.30.0'), mode: 0o755 } });
  const btmTar = makeTarGz({ btm: { content: makeFakeExecutable('btm', '0.10.2'), mode: 0o755 } });
  const fzfTar = makeTarGz({ fzf: { content: makeFakeExecutable('fzf', '0.60.0'), mode: 0o755 } });
  const ageTar = makeTarGz({
    'age/age': { content: makeFakeExecutable('age', '1.2.1'), mode: 0o755 },
    'age/age-keygen': { content: makeFakeExecutable('age-keygen', '1.2.1'), mode: 0o755 },
  });
  const stepTar = makeTarGz({ 'step_0.28/bin/step': { content: makeFakeExecutable('step', '0.28.0'), mode: 0o755 } });
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end(
        [
          `linux-x86_64\tmlr\t${srv.baseUrl}/assets/miller.tar.gz`,
          `linux-x86_64\touch\t${srv.baseUrl}/assets/ouch.tar.gz`,
          `linux-x86_64\tfx\t${srv.baseUrl}/assets/fx_linux_amd64`,
          `linux-x86_64\txh\t${srv.baseUrl}/assets/xh.tar.gz`,
          `linux-x86_64\twebsocat\t${srv.baseUrl}/assets/websocat.x86_64-unknown-linux-musl`,
          `linux-x86_64\tgh\t${srv.baseUrl}/assets/gh.tar.gz`,
          `linux-x86_64\tlazygit\t${srv.baseUrl}/assets/lazygit.tar.gz`,
          `linux-x86_64\tgitleaks\t${srv.baseUrl}/assets/gitleaks.tar.gz`,
          `linux-x86_64\tgdu\t${srv.baseUrl}/assets/gdu_linux_amd64.tgz`,
          `linux-x86_64\tbtm\t${srv.baseUrl}/assets/bottom.tar.gz`,
          `linux-x86_64\tfzf\t${srv.baseUrl}/assets/fzf.tar.gz`,
          `linux-x86_64\ttldr\t${srv.baseUrl}/assets/tealdeer-linux-x86_64-musl`,
          `linux-x86_64\tage\t${srv.baseUrl}/assets/age.tar.gz`,
          `linux-x86_64\tsops\t${srv.baseUrl}/assets/sops-v3.9.linux.amd64`,
          `linux-x86_64\tstep\t${srv.baseUrl}/assets/step.tar.gz`,
          `linux-x86_64\tmkcert\t${srv.baseUrl}/assets/mkcert-v1.4-linux-amd64`,
        ].join('\n') + '\n',
      );
    },
    '/assets/miller.tar.gz': (_req, res) => { res.writeHead(200); res.end(mlrTar); },
    '/assets/ouch.tar.gz': (_req, res) => { res.writeHead(200); res.end(ouchTar); },
    '/assets/fx_linux_amd64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('fx', '35.0.0')); },
    '/assets/xh.tar.gz': (_req, res) => { res.writeHead(200); res.end(xhTar); },
    '/assets/websocat.x86_64-unknown-linux-musl': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('websocat', '1.14.0')); },
    '/assets/gh.tar.gz': (_req, res) => { res.writeHead(200); res.end(ghTar); },
    '/assets/lazygit.tar.gz': (_req, res) => { res.writeHead(200); res.end(lazygitTar); },
    '/assets/gitleaks.tar.gz': (_req, res) => { res.writeHead(200); res.end(gitleaksTar); },
    '/assets/gdu_linux_amd64.tgz': (_req, res) => { res.writeHead(200); res.end(gduTar); },
    '/assets/bottom.tar.gz': (_req, res) => { res.writeHead(200); res.end(btmTar); },
    '/assets/fzf.tar.gz': (_req, res) => { res.writeHead(200); res.end(fzfTar); },
    '/assets/tealdeer-linux-x86_64-musl': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('tldr', '1.7.1')); },
    '/assets/age.tar.gz': (_req, res) => { res.writeHead(200); res.end(ageTar); },
    '/assets/sops-v3.9.linux.amd64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('sops', '3.9.4')); },
    '/assets/step.tar.gz': (_req, res) => { res.writeHead(200); res.end(stepTar); },
    '/assets/mkcert-v1.4-linux-amd64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('mkcert', '1.4.4')); },
  });

  try {
    const res = await runInstall(
      ['--only', 'mlr,ouch,fx,xh,websocat,gh,lazygit,gitleaks,gdu,btm,fzf,tldr,age,sops,step,mkcert'],
      {
        HOME: tmpHome,
        BIN_DIR: binDir,
        LIB_DIR: libDir,
        GITHUB_BASE: srv.baseUrl,
        GITHUB_API_BASE: srv.baseUrl,
      },
    );
    assert.equal(res.exitCode, 0, res.stderr);

    assert.equal(execFileSync(path.join(binDir, 'mlr'), ['--version'], { encoding: 'utf8' }).trim(), 'mlr 6.13.0');
    assert.equal(execFileSync(path.join(binDir, 'gdu'), ['--version'], { encoding: 'utf8' }).trim(), 'gdu 5.30.0');
    assert.equal(execFileSync(path.join(binDir, 'tldr'), ['--version'], { encoding: 'utf8' }).trim(), 'tldr 1.7.1');
    assert.equal(execFileSync(path.join(binDir, 'age'), ['--version'], { encoding: 'utf8' }).trim(), 'age 1.2.1');
    assert.equal(execFileSync(path.join(binDir, 'age-keygen'), ['--version'], { encoding: 'utf8' }).trim(), 'age-keygen 1.2.1');
    assert.equal(execFileSync(path.join(binDir, 'step'), ['--version'], { encoding: 'utf8' }).trim(), 'step 0.28.0');
    assert.equal(execFileSync(path.join(binDir, 'mkcert'), ['--version'], { encoding: 'utf8' }).trim(), 'mkcert 1.4.4');

    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
    });
    assert.equal(checkRes.exitCode, 0);
    assert.match(checkRes.stdout, /OK\tmlr\s+/);
    assert.match(checkRes.stdout, /OK\tgdu\s+/);
    assert.match(checkRes.stdout, /OK\ttldr\s+/);
    assert.match(checkRes.stdout, /OK\tage-keygen\s+/);
    assert.match(checkRes.stdout, /OK\tstep\s+/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('Android aarch64 batches Termux packages (miller, bottom, tealdeer, lazygit, gitleaks, fzf, xh, age, sops) alongside static ARM64 binaries (fx, websocat, step, mkcert)', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-toolbox-arm-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const prefixDir = path.join(tmpHome, 'usr');
  const prefixBin = path.join(prefixDir, 'bin');
  const shimDir = path.join(tmpHome, 'shims');
  const pkgInstalledLog = path.join(tmpHome, 'pkg_installed.log');
  fs.mkdirSync(prefixBin, { recursive: true });
  fs.mkdirSync(shimDir, { recursive: true });

  fs.writeFileSync(
    path.join(shimDir, 'uname'),
    `#!/usr/bin/env bash
case "$1" in
  -m) echo "aarch64" ;;
  -o) echo "Android" ;;
  *) /usr/bin/uname "$@" ;;
esac
`,
    { mode: 0o755 },
  );

  fs.writeFileSync(
    path.join(shimDir, 'apt-cache'),
    `#!/usr/bin/env bash
if [ "$1" = "show" ]; then
  shift
  for p in "$@"; do
    case "$p" in
      miller|bottom|tealdeer|lazygit|gitleaks|fzf|xh|age|sops)
        echo "Package: $p"
        ;;
    esac
  done
fi
`,
    { mode: 0o755 },
  );

  fs.writeFileSync(
    path.join(shimDir, 'pkg'),
    `#!/usr/bin/env bash
if [ "$1" = "install" ]; then
  shift
  for p in "$@"; do
    [ "$p" = "-y" ] && continue
    echo "$p" >> "${pkgInstalledLog}"
    cmd="$p"
    case "$p" in
      miller) cmd="mlr" ;;
      bottom) cmd="btm" ;;
      tealdeer) cmd="tldr" ;;
    esac
    printf '#!/usr/bin/env bash\\necho "%s pkg-android"\\n' "$cmd" > "${prefixBin}/$cmd"
    chmod +x "${prefixBin}/$cmd"
  done
fi
`,
    { mode: 0o755 },
  );

  const stepTar = makeTarGz({ 'step_0.28/bin/step': { content: makeFakeExecutable('step', '0.28.0-arm64'), mode: 0o755 } });
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end(
        [
          `android-aarch64\tfx\t${srv.baseUrl}/assets/fx_linux_arm64`,
          `android-aarch64\twebsocat\t${srv.baseUrl}/assets/websocat.aarch64-unknown-linux-musl`,
          `android-aarch64\tstep\t${srv.baseUrl}/assets/step-arm64.tar.gz`,
          `android-aarch64\tmkcert\t${srv.baseUrl}/assets/mkcert-v1.4-linux-arm64`,
        ].join('\n') + '\n',
      );
    },
    '/assets/fx_linux_arm64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('fx', '35.0.0-arm64')); },
    '/assets/websocat.aarch64-unknown-linux-musl': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('websocat', '1.14.0-arm64')); },
    '/assets/step-arm64.tar.gz': (_req, res) => { res.writeHead(200); res.end(stepTar); },
    '/assets/mkcert-v1.4-linux-arm64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('mkcert', '1.4.4-arm64')); },
  });

  try {
    const res = await runInstall(
      ['--only', 'mlr,btm,tldr,lazygit,gitleaks,fzf,xh,age,sops,fx,websocat,step,mkcert'],
      {
        HOME: tmpHome,
        PREFIX: prefixDir,
        BIN_DIR: binDir,
        LIB_DIR: libDir,
        PATH: `${shimDir}:${prefixBin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        GITHUB_BASE: srv.baseUrl,
        GITHUB_API_BASE: srv.baseUrl,
      },
    );
    assert.equal(res.exitCode, 0, res.stderr);

    const installedPkgs = fs.readFileSync(pkgInstalledLog, 'utf8').trim().split('\n');
    for (const expectedPkg of ['miller', 'bottom', 'tealdeer', 'lazygit', 'gitleaks', 'fzf', 'xh', 'age', 'sops']) {
      assert.equal(installedPkgs.includes(expectedPkg), true, `expected pkg ${expectedPkg}`);
    }
    assert.equal(
      execFileSync(path.join(prefixBin, 'websocat'), ['--version'], { encoding: 'utf8' }).trim(),
      'websocat 1.14.0-arm64',
    );
    assert.equal(fs.lstatSync(path.join(prefixBin, 'fx')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(prefixBin, 'step')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(prefixBin, 'mkcert')).isSymbolicLink(), true);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('x86_64 ultra-lightweight CLIs: tombi, zip (fend, sad), tar.gz (hexyl, pastel, grex, tspin, qrtool, rip, dysk, csview, erd, hck), standalone (shfmt, oha, jaq)', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-ultralight-x86-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const tombiTar = makeTarGz({ 'tombi-cli/tombi': { content: makeFakeExecutable('tombi', '1.12.6'), mode: 0o755 } });
  const hexylTar = makeTarGz({ 'hexyl-0.16/hexyl': { content: makeFakeExecutable('hexyl', '0.16.0'), mode: 0o755 } });
  const pastelTar = makeTarGz({ 'pastel-0.10/pastel': { content: makeFakeExecutable('pastel', '0.10.0'), mode: 0o755 } });
  const grexTar = makeTarGz({ grex: { content: makeFakeExecutable('grex', '1.4.5'), mode: 0o755 } });
  const tspinTar = makeTarGz({ tspin: { content: makeFakeExecutable('tspin', '4.0.0'), mode: 0o755 } });
  const qrtoolTar = makeTarGz({ 'qrtool-0.13/qrtool': { content: makeFakeExecutable('qrtool', '0.13.2'), mode: 0o755 } });
  const ripTar = makeTarGz({ rip: { content: makeFakeExecutable('rip', '0.9.4'), mode: 0o755 } });
  const dyskTar = makeTarGz({ dysk: { content: makeFakeExecutable('dysk', '3.8.2'), mode: 0o755 } });
  const csviewTar = makeTarGz({ 'csview-1.3/csview': { content: makeFakeExecutable('csview', '1.3.4'), mode: 0o755 } });
  const erdTar = makeTarGz({ 'erd-3.1/erd': { content: makeFakeExecutable('erd', '3.1.2'), mode: 0o755 } });
  const hckTar = makeTarGz({ 'hck-0.11/hck': { content: makeFakeExecutable('hck', '0.11.6'), mode: 0o755 } });
  const sadZip = makeZip({ sad: { content: makeFakeExecutable('sad', '0.4.32'), mode: 0o755 } });
  const fendZip = makeZip({ fend: { content: makeFakeExecutable('fend', '1.5.6'), mode: 0o755 } });
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end(
        [
          `linux-x86_64\ttombi\t${srv.baseUrl}/assets/tombi.tar.gz`,
          `linux-x86_64\thexyl\t${srv.baseUrl}/assets/hexyl.tar.gz`,
          `linux-x86_64\tpastel\t${srv.baseUrl}/assets/pastel.tar.gz`,
          `linux-x86_64\tgrex\t${srv.baseUrl}/assets/grex.tar.gz`,
          `linux-x86_64\ttspin\t${srv.baseUrl}/assets/tailspin.tar.gz`,
          `linux-x86_64\tqrtool\t${srv.baseUrl}/assets/qrtool.tar.gz`,
          `linux-x86_64\trip\t${srv.baseUrl}/assets/rip2.tar.gz`,
          `linux-x86_64\tdysk\t${srv.baseUrl}/assets/dysk.tar.gz`,
          `linux-x86_64\tcsview\t${srv.baseUrl}/assets/csview.tar.gz`,
          `linux-x86_64\terd\t${srv.baseUrl}/assets/erd.tar.gz`,
          `linux-x86_64\thck\t${srv.baseUrl}/assets/hck.tar.gz`,
          `linux-x86_64\tsad\t${srv.baseUrl}/assets/sad.zip`,
          `linux-x86_64\tjaq\t${srv.baseUrl}/assets/jaq-x86_64-unknown-linux-musl`,
          `linux-x86_64\tfend\t${srv.baseUrl}/assets/fend.zip`,
          `linux-x86_64\tshfmt\t${srv.baseUrl}/assets/shfmt_v3.10_linux_amd64`,
          `linux-x86_64\toha\t${srv.baseUrl}/assets/oha-linux-amd64`,
        ].join('\n') + '\n',
      );
    },
    '/assets/tombi.tar.gz': (_req, res) => { res.writeHead(200); res.end(tombiTar); },
    '/assets/hexyl.tar.gz': (_req, res) => { res.writeHead(200); res.end(hexylTar); },
    '/assets/pastel.tar.gz': (_req, res) => { res.writeHead(200); res.end(pastelTar); },
    '/assets/grex.tar.gz': (_req, res) => { res.writeHead(200); res.end(grexTar); },
    '/assets/tailspin.tar.gz': (_req, res) => { res.writeHead(200); res.end(tspinTar); },
    '/assets/qrtool.tar.gz': (_req, res) => { res.writeHead(200); res.end(qrtoolTar); },
    '/assets/rip2.tar.gz': (_req, res) => { res.writeHead(200); res.end(ripTar); },
    '/assets/dysk.tar.gz': (_req, res) => { res.writeHead(200); res.end(dyskTar); },
    '/assets/csview.tar.gz': (_req, res) => { res.writeHead(200); res.end(csviewTar); },
    '/assets/erd.tar.gz': (_req, res) => { res.writeHead(200); res.end(erdTar); },
    '/assets/hck.tar.gz': (_req, res) => { res.writeHead(200); res.end(hckTar); },
    '/assets/sad.zip': (_req, res) => { res.writeHead(200); res.end(sadZip); },
    '/assets/jaq-x86_64-unknown-linux-musl': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('jaq', '2.3.0')); },
    '/assets/fend.zip': (_req, res) => { res.writeHead(200); res.end(fendZip); },
    '/assets/shfmt_v3.10_linux_amd64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('shfmt', '3.10.0')); },
    '/assets/oha-linux-amd64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('oha', '1.8.0')); },
  });

  try {
    const res = await runInstall(
      ['--only', 'tombi,hexyl,pastel,grex,tspin,qrtool,rip,dysk,csview,erd,hck,sad,jaq,fend,shfmt,oha'],
      {
        HOME: tmpHome,
        BIN_DIR: binDir,
        LIB_DIR: libDir,
        GITHUB_BASE: srv.baseUrl,
        GITHUB_API_BASE: srv.baseUrl,
      },
    );
    assert.equal(res.exitCode, 0, res.stderr);

    assert.equal(execFileSync(path.join(binDir, 'tombi'), ['--version'], { encoding: 'utf8' }).trim(), 'tombi 1.12.6');
    assert.equal(execFileSync(path.join(binDir, 'hexyl'), ['--version'], { encoding: 'utf8' }).trim(), 'hexyl 0.16.0');
    assert.equal(execFileSync(path.join(binDir, 'dysk'), ['--version'], { encoding: 'utf8' }).trim(), 'dysk 3.8.2');
    assert.equal(execFileSync(path.join(binDir, 'csview'), ['--version'], { encoding: 'utf8' }).trim(), 'csview 1.3.4');
    assert.equal(execFileSync(path.join(binDir, 'erd'), ['--version'], { encoding: 'utf8' }).trim(), 'erd 3.1.2');
    assert.equal(execFileSync(path.join(binDir, 'hck'), ['--version'], { encoding: 'utf8' }).trim(), 'hck 0.11.6');
    assert.equal(execFileSync(path.join(binDir, 'sad'), ['--version'], { encoding: 'utf8' }).trim(), 'sad 0.4.32');
    assert.equal(execFileSync(path.join(binDir, 'jaq'), ['--version'], { encoding: 'utf8' }).trim(), 'jaq 2.3.0');
    assert.equal(execFileSync(path.join(binDir, 'fend'), ['--version'], { encoding: 'utf8' }).trim(), 'fend 1.5.6');
    assert.equal(execFileSync(path.join(binDir, 'tspin'), ['--version'], { encoding: 'utf8' }).trim(), 'tspin 4.0.0');
    assert.equal(execFileSync(path.join(binDir, 'qrtool'), ['--version'], { encoding: 'utf8' }).trim(), 'qrtool 0.13.2');
    assert.equal(execFileSync(path.join(binDir, 'rip'), ['--version'], { encoding: 'utf8' }).trim(), 'rip 0.9.4');
    assert.equal(execFileSync(path.join(binDir, 'shfmt'), ['--version'], { encoding: 'utf8' }).trim(), 'shfmt 3.10.0');
    assert.equal(execFileSync(path.join(binDir, 'oha'), ['--version'], { encoding: 'utf8' }).trim(), 'oha 1.8.0');

    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
    });
    assert.equal(checkRes.exitCode, 0);
    assert.match(checkRes.stdout, /OK\ttaplo\s+/);
    assert.match(checkRes.stdout, /OK\tdysk\s+/);
    assert.match(checkRes.stdout, /OK\tcsview\s+/);
    assert.match(checkRes.stdout, /OK\terd\s+/);
    assert.match(checkRes.stdout, /OK\thck\s+/);
    assert.match(checkRes.stdout, /OK\tsad\s+/);
    assert.match(checkRes.stdout, /OK\tjaq\s+/);
    assert.match(checkRes.stdout, /OK\thexyl\s+/);
    assert.match(checkRes.stdout, /OK\ttspin\s+/);
    assert.match(checkRes.stdout, /OK\trip\s+/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('x86_64 CI quality gate CLIs: biome, actionlint, zizmor, opengrep, betterleaks, trivy, typos, scc, resvg, oxipng', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-ci-x86-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const actionlintTar = makeTarGz({ actionlint: { content: makeFakeExecutable('actionlint', '1.7.12'), mode: 0o755 } });
  const zizmorTar = makeTarGz({ zizmor: { content: makeFakeExecutable('zizmor', '1.33.1'), mode: 0o755 } });
  const typosTar = makeTarGz({ typos: { content: makeFakeExecutable('typos', '1.53.0'), mode: 0o755 } });
  const sccTar = makeTarGz({ scc: { content: makeFakeExecutable('scc', '4.1.0'), mode: 0o755 } });
  const resvgTar = makeTarGz({ resvg: { content: makeFakeExecutable('resvg', '0.51.0'), mode: 0o755 } });
  const oxipngTar = makeTarGz({ oxipng: { content: makeFakeExecutable('oxipng', '10.2.1'), mode: 0o755 } });
  const dprintZip = makeZip({ dprint: { content: makeFakeExecutable('dprint', '0.50.0'), mode: 0o755 } });
  const rumdlTar = makeTarGz({ rumdl: { content: makeFakeExecutable('rumdl', '0.0.120'), mode: 0o755 } });
  const hkTar = makeTarGz({ hk: { content: makeFakeExecutable('hk', '2.18.0'), mode: 0o755 } });
  const trivyTar = makeTarGz({ trivy: { content: makeFakeExecutable('trivy', '0.77.0'), mode: 0o755 } });
  const betterleaksTar = makeTarGz({ betterleaks: { content: makeFakeExecutable('betterleaks', '2.0.3'), mode: 0o755 } });
  const duaTar = makeTarGz({ 'dua-3.2.0/dua': { content: makeFakeExecutable('dua', '3.2.0'), mode: 0o755 } });
  const hurlTar = makeTarGz({ 'hurl-8.1.0/bin/hurl': { content: makeFakeExecutable('hurl', '8.1.0'), mode: 0o755 } });
  const gitAbsorbTar = makeTarGz({ 'git-absorb-0.9.0/git-absorb': { content: makeFakeExecutable('git-absorb', '0.9.0'), mode: 0o755 } });
  const xcpTar = makeTarGz({ 'xcp-0.24.0/xcp': { content: makeFakeExecutable('xcp', '0.24.0'), mode: 0o755 } });
  const jnvArchive = execFileSync(
    'python3',
    [
      '-c',
      'import io, sys, tarfile; buf = io.BytesIO(); data = sys.argv[1].encode(); ti = tarfile.TarInfo("jnv"); ti.size = len(data); ti.mode = 0o755; tf = tarfile.open(fileobj=buf, mode="w:xz"); tf.addfile(ti, io.BytesIO(data)); tf.close(); sys.stdout.buffer.write(buf.getvalue())',
      makeFakeExecutable('jnv', '0.7.1'),
    ],
    { maxBuffer: 10 * 1024 * 1024 },
  );
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end(
        [
          `linux-x86_64\tbiome\t${srv.baseUrl}/assets/biome-linux-x64-musl`,
          `linux-x86_64\tdprint\t${srv.baseUrl}/assets/dprint.zip`,
          `linux-x86_64\trumdl\t${srv.baseUrl}/assets/rumdl.tar.gz`,
          `linux-x86_64\thk\t${srv.baseUrl}/assets/hk.tar.gz`,
          `linux-x86_64\topengrep\t${srv.baseUrl}/assets/opengrep_linux_x86`,
          `linux-x86_64\tbetterleaks\t${srv.baseUrl}/assets/betterleaks.tar.gz`,
          `linux-x86_64\ttrivy\t${srv.baseUrl}/assets/trivy.tar.gz`,
          `linux-x86_64\tdua\t${srv.baseUrl}/assets/dua.tar.gz`,
          `linux-x86_64\thurl\t${srv.baseUrl}/assets/hurl.tar.gz`,
          `linux-x86_64\tgit-absorb\t${srv.baseUrl}/assets/git-absorb.tar.gz`,
          `linux-x86_64\txcp\t${srv.baseUrl}/assets/xcp.tar.gz`,
          `linux-x86_64\tjnv\t${srv.baseUrl}/assets/jnv.tar.xz`,
          `linux-x86_64\tactionlint\t${srv.baseUrl}/assets/actionlint.tar.gz`,
          `linux-x86_64\tzizmor\t${srv.baseUrl}/assets/zizmor.tar.gz`,
          `linux-x86_64\tosv-scanner\t${srv.baseUrl}/assets/osv-scanner_linux_amd64`,
          `linux-x86_64\ttypos\t${srv.baseUrl}/assets/typos.tar.gz`,
          `linux-x86_64\tscc\t${srv.baseUrl}/assets/scc.tar.gz`,
          `linux-x86_64\tresvg\t${srv.baseUrl}/assets/resvg.tar.gz`,
          `linux-x86_64\toxipng\t${srv.baseUrl}/assets/oxipng.tar.gz`,
        ].join('\n') + '\n',
      );
    },
    '/assets/biome-linux-x64-musl': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('biome', '2.6.12')); },
    '/assets/dprint.zip': (_req, res) => { res.writeHead(200); res.end(dprintZip); },
    '/assets/rumdl.tar.gz': (_req, res) => { res.writeHead(200); res.end(rumdlTar); },
    '/assets/hk.tar.gz': (_req, res) => { res.writeHead(200); res.end(hkTar); },
    '/assets/opengrep_linux_x86': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('opengrep', '2.2.0')); },
    '/assets/betterleaks.tar.gz': (_req, res) => { res.writeHead(200); res.end(betterleaksTar); },
    '/assets/trivy.tar.gz': (_req, res) => { res.writeHead(200); res.end(trivyTar); },
    '/assets/dua.tar.gz': (_req, res) => { res.writeHead(200); res.end(duaTar); },
    '/assets/hurl.tar.gz': (_req, res) => { res.writeHead(200); res.end(hurlTar); },
    '/assets/git-absorb.tar.gz': (_req, res) => { res.writeHead(200); res.end(gitAbsorbTar); },
    '/assets/xcp.tar.gz': (_req, res) => { res.writeHead(200); res.end(xcpTar); },
    '/assets/jnv.tar.xz': (_req, res) => { res.writeHead(200); res.end(jnvArchive); },
    '/assets/actionlint.tar.gz': (_req, res) => { res.writeHead(200); res.end(actionlintTar); },
    '/assets/zizmor.tar.gz': (_req, res) => { res.writeHead(200); res.end(zizmorTar); },
    '/assets/typos.tar.gz': (_req, res) => { res.writeHead(200); res.end(typosTar); },
    '/assets/scc.tar.gz': (_req, res) => { res.writeHead(200); res.end(sccTar); },
    '/assets/resvg.tar.gz': (_req, res) => { res.writeHead(200); res.end(resvgTar); },
    '/assets/oxipng.tar.gz': (_req, res) => { res.writeHead(200); res.end(oxipngTar); },
  });

  try {
    const res = await runInstall(
      ['--only', 'biome,dprint,rumdl,hk,opengrep,betterleaks,trivy,dua,hurl,git-absorb,xcp,jnv,actionlint,zizmor,typos,scc,resvg,oxipng'],
      {
        HOME: tmpHome,
        BIN_DIR: binDir,
        LIB_DIR: libDir,
        GITHUB_BASE: srv.baseUrl,
        GITHUB_API_BASE: srv.baseUrl,
      },
    );
    assert.equal(res.exitCode, 0, res.stderr);
    for (const [cmd, ver] of [
      ['biome', '2.6.12'],
      ['dprint', '0.50.0'],
      ['rumdl', '0.0.120'],
      ['hk', '2.18.0'],
      ['opengrep', '2.2.0'],
      ['betterleaks', '2.0.3'],
      ['trivy', '0.77.0'],
      ['dua', '3.2.0'],
      ['hurl', '8.1.0'],
      ['git-absorb', '0.9.0'],
      ['xcp', '0.24.0'],
      ['jnv', '0.7.1'],
      ['actionlint', '1.7.12'],
      ['zizmor', '1.33.1'],
      ['typos', '1.53.0'],
      ['scc', '4.1.0'],
      ['resvg', '0.51.0'],
      ['oxipng', '10.2.1'],
    ]) {
      assert.equal(
        execFileSync(path.join(binDir, cmd), ['--version'], { encoding: 'utf8' }).trim(),
        `${cmd} ${ver}`,
      );
    }

    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
    });
    assert.equal(checkRes.exitCode, 0);
    for (const cmd of ['biome', 'dprint', 'rumdl', 'hk', 'opengrep', 'betterleaks', 'trivy', 'dua', 'hurl', 'git-absorb', 'xcp', 'jnv', 'actionlint', 'zizmor', 'typos', 'scc', 'resvg', 'oxipng']) {
      assert.match(checkRes.stdout, new RegExp(`OK\\t${cmd}\\s+`));
    }
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('Node/TypeScript CLIs: --only tsc,tsx,eslint batches npm install -g and passes --check', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-npm-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const shimDir = path.join(tmpHome, 'shims');
  const npmLog = path.join(tmpHome, 'npm_calls.log');
  fs.mkdirSync(shimDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  fs.writeFileSync(
    path.join(shimDir, 'npm'),
    `#!/usr/bin/env bash
echo "$*" >> "${npmLog}"
if [ "\${MOCK_NPM_FAIL:-0}" = "1" ]; then
  echo "npm ERR! EACCES simulated failure" >&2
  exit 1
fi
if [ "$1" = "install" ] && [ "$2" = "-g" ]; then
  shift 2
  while [ $# -gt 0 ]; do
    case "$1" in
      --prefix) shift 2 ;;
      --*) shift ;;
      *)
        p="$1"
        shift
        cmd="$p"
        [ "$p" = "typescript" ] && cmd="tsc"
        printf '#!/usr/bin/env bash\\necho "%s mock-1.0.0"\\n' "$cmd" > "${binDir}/$cmd"
        chmod +x "${binDir}/$cmd"
        ;;
    esac
  done
fi
`,
    { mode: 0o755 },
  );

  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end('\n');
    },
  });

  try {
    const res = await runInstall(['--only', 'tsc,tsx,eslint', '--force'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    const npmCalls = fs.readFileSync(npmLog, 'utf8').trim().split('\n').filter(Boolean);
    assert.equal(npmCalls.length, 1, `Expected 1 batched npm call, got ${npmCalls.length}`);
    assert.equal(npmCalls[0], `install -g --prefix ${path.join(tmpHome, '.local')} --no-audit --no-fund --prefer-offline --loglevel=error --progress=false typescript tsx eslint`);

    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
    });
    assert.equal(checkRes.exitCode, 0);
    for (const cmd of ['tsc', 'tsx', 'eslint']) {
      assert.match(checkRes.stdout, new RegExp(`OK\\t${cmd}\\s+`));
    }

    // --no-npm skips npm entirely and failure logs surface actual npm ERR! reason
    for (const cmd of ['tsc', 'tsx', 'eslint']) fs.unlinkSync(path.join(binDir, cmd));
    fs.writeFileSync(npmLog, '');
    const skipNpmRes = await runInstall(['--only', 'tsc,eslint', '--no-npm', '--force'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(skipNpmRes.exitCode, 0, skipNpmRes.stderr);
    assert.equal(fs.readFileSync(npmLog, 'utf8').trim(), '');
    assert.match(skipNpmRes.stdout, /skipped via --no-npm/);

    const failNpmRes = await runInstall(['--only', 'tsc', '--force'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      MOCK_NPM_FAIL: '1',
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(failNpmRes.exitCode, 0);
    assert.match(failNpmRes.stderr, /EACCES simulated failure/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('GitHub auth check: already authenticated with repo scope runs gh auth setup-git automatically', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-gh-ok-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const shimDir = path.join(tmpHome, 'shims');
  const ghLog = path.join(tmpHome, 'gh_calls.log');
  const gitConfig = path.join(tmpHome, '.gitconfig');
  fs.mkdirSync(shimDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(gitConfig, '', 'utf8');

  fs.writeFileSync(
    path.join(shimDir, 'gh'),
    `#!/usr/bin/env bash
echo "$*" >> "${ghLog}"
case "$1 $2" in
  "--version ") echo "gh version 2.67.0" ;;
  "auth status")
    echo "github.com"
    echo "  ✓ Logged in to github.com account testuser (keyring)"
    echo "  - Token scopes: 'gist', 'read:org', 'repo'"
    exit 0
    ;;
  "auth setup-git")
    git config --global credential.https://github.com.helper "!${shimDir}/gh auth git-credential"
    exit 0
    ;;
  *) exit 0 ;;
esac
`,
    { mode: 0o755 },
  );

  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });
  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end('\n');
    },
  });

  try {
    const res = await runInstall(['--only', 'gh'], {
      HOME: tmpHome,
      GIT_CONFIG_GLOBAL: gitConfig,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    assert.match(res.stdout, /GITHUB_AUTH=ok/);
    const calls = fs.readFileSync(ghLog, 'utf8');
    assert.match(calls, /auth setup-git/);
    assert.doesNotMatch(calls, /auth login/);

    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      GIT_CONFIG_GLOBAL: gitConfig,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
    });
    assert.equal(checkRes.exitCode, 0);
    assert.match(checkRes.stdout, /GITHUB_AUTH=ok/);
    assert.match(checkRes.stdout, /GITHUB_GIT_CRED=ok/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('GitHub auth check: public_repo/repo:status does not satisfy private repo scope and --no-gh-login skips check', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-gh-scope-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const shimDir = path.join(tmpHome, 'shims');
  const gitConfig = path.join(tmpHome, '.gitconfig');
  fs.mkdirSync(shimDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(gitConfig, '', 'utf8');

  fs.writeFileSync(
    path.join(shimDir, 'gh'),
    `#!/usr/bin/env bash
case "$1 $2" in
  "--version ") echo "gh version 2.67.0" ;;
  "auth status")
    echo "github.com"
    echo "  ✓ Logged in to github.com account testuser (keyring)"
    echo "  - Token scopes: 'public_repo', 'repo:status', 'gist'"
    exit 0
    ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );

  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });
  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end('\n');
    },
  });

  try {
    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      GIT_CONFIG_GLOBAL: gitConfig,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
    });
    assert.equal(checkRes.exitCode, 0);
    assert.match(checkRes.stdout, /GITHUB_AUTH=missing_scope/);
    assert.match(checkRes.stdout, /GITHUB_GIT_CRED=missing/);

    // Non-interactive --only gh prints gh auth refresh guidance without hanging
    const res = await runInstall(['--only', 'gh'], {
      HOME: tmpHome,
      GIT_CONFIG_GLOBAL: gitConfig,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    assert.match(res.stderr, /gh auth refresh --hostname github\.com --scopes repo/);

    // --no-gh-login skips auth check completely
    const skipRes = await runInstall(['--only', 'gh', '--no-gh-login'], {
      HOME: tmpHome,
      GIT_CONFIG_GLOBAL: gitConfig,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(skipRes.exitCode, 0, skipRes.stderr);
    assert.doesNotMatch(skipRes.stderr, /gh auth refresh/);
    assert.doesNotMatch(skipRes.stdout, /GITHUB_AUTH=/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('GitHub auth interactive PTY flow: prompts on /dev/tty even when piped, strips GITHUB_TOKEN, runs web device login + setup-git', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-gh-pty-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const shimDir = path.join(tmpHome, 'shims');
  const stateFile = path.join(tmpHome, 'gh_authed');
  const ghLog = path.join(tmpHome, 'gh_pty.log');
  const gitConfig = path.join(tmpHome, '.gitconfig');
  fs.mkdirSync(shimDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(gitConfig, '', 'utf8');

  fs.writeFileSync(
    path.join(shimDir, 'gh'),
    `#!/usr/bin/env bash
echo "ENV_TOKEN=\${GITHUB_TOKEN:-unset}:\${GH_TOKEN:-unset} ARGS=$*" >> "${ghLog}"
case "$1 $2" in
  "--version ") echo "gh version 2.67.0" ;;
  "auth status")
    if [ -f "${stateFile}" ] && [ -z "\${GITHUB_TOKEN:-}\${GH_TOKEN:-}" ]; then
      echo "github.com"
      echo "  ✓ Logged in to github.com account testuser (keyring)"
      echo "  - Token scopes: 'repo'"
      exit 0
    fi
    echo "You are not logged into any GitHub hosts." >&2
    exit 1
    ;;
  "auth login")
    echo "ONE_TIME_CODE=ABCD-1234"
    : > "${stateFile}"
    exit 0
    ;;
  "auth setup-git")
    git config --global credential.https://github.com.helper "!${shimDir}/gh auth git-credential"
    exit 0
    ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );

  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });
  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end('\n');
    },
  });

  try {
    // Run install.sh piped via stdin (`cat install.sh | bash -s -- --only gh`) inside a real PTY
    const pyScript = `
import fcntl, os, pty, select, subprocess, sys, termios, time
master, slave = pty.openpty()
def setup_ctty():
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
env = os.environ.copy()
cmd = ["bash", "-c", "cat " + sys.argv[1] + " | bash -s -- --only gh"]
proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=slave, stderr=slave, env=env, preexec_fn=setup_ctty, close_fds=True)
os.close(slave)
out = bytearray()
sent_enter = False
deadline = time.time() + 10
while time.time() < deadline:
    r, _, _ = select.select([master], [], [], 0.2)
    if master in r:
        try:
            chunk = os.read(master, 4096)
        except OSError:
            break
        if not chunk:
            break
        out.extend(chunk)
        if (not sent_enter) and b"[Y/n]" in out:
            os.write(master, b"\\n")
            sent_enter = True
    elif proc.poll() is not None:
        break
rc = proc.wait(timeout=5)
os.close(master)
sys.stdout.buffer.write(out)
sys.exit(rc)
`;
    const ptyOut = await new Promise<string>((resolve, reject) => {
      execFile(
        'python3',
        ['-c', pyScript, INSTALL_SH],
        {
          env: {
            ...process.env,
            NO_RC: '1',
            HOME: tmpHome,
            GIT_CONFIG_GLOBAL: gitConfig,
            BIN_DIR: binDir,
            LIB_DIR: libDir,
            PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            GITHUB_TOKEN: 'readonly-rate-limit-token',
            GITHUB_BASE: srv.baseUrl,
            GITHUB_API_BASE: srv.baseUrl,
          },
          encoding: 'utf8',
          timeout: 15000,
        },
        (err, stdout, stderr) => {
          if (err) {
            reject(new Error(`${err.message}\nstdout:\n${stdout}\nstderr:\n${stderr}`));
            return;
          }
          resolve(stdout);
        },
      );
    });

    assert.match(ptyOut, /\[Y\/n\]/);
    assert.match(ptyOut, /ONE_TIME_CODE=ABCD-1234/);
    assert.match(ptyOut, /GITHUB_AUTH=ok/);
    assert.match(ptyOut, /GITHUB_TOKEN\/GH_TOKEN/);
    const calls = fs.readFileSync(ghLog, 'utf8');
    assert.match(calls, /ENV_TOKEN=unset:unset ARGS=auth login --hostname github\.com --git-protocol https --scopes repo --web/);
    assert.match(calls, /ENV_TOKEN=unset:unset ARGS=auth setup-git --hostname github\.com/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('Audit regression: multi-account checks active account scope, trailing empty git helper is missing, and valid hosts.yml skips re-login under read-only env token', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-audit-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');
  const shimDir = path.join(tmpHome, 'shims');
  const gitConfig = path.join(tmpHome, '.gitconfig');
  fs.mkdirSync(shimDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  // Empty helper line resets the preceding gh auth git-credential helper
  fs.writeFileSync(
    gitConfig,
    `[credential "https://github.com"]\n\thelper = !/usr/bin/gh auth git-credential\n\thelper = \n`,
    'utf8',
  );

  // First account (inactive) has 'repo', second account (active) only has 'public_repo'
  fs.writeFileSync(
    path.join(shimDir, 'gh'),
    `#!/usr/bin/env bash
case "$1 $2" in
  "--version ") echo "gh version 2.67.0" ;;
  "auth status")
    if [ -n "\${GITHUB_TOKEN:-}\${GH_TOKEN:-}" ]; then
      echo "github.com"
      echo "  ✓ Logged in to github.com account env-readonly (GITHUB_TOKEN)"
      echo "  - Active account: true"
      echo "  - Token scopes: 'public_repo'"
      exit 0
    fi
    echo "github.com"
    echo "  ✓ Logged in to github.com account old-user (keyring)"
    echo "  - Active account: false"
    echo "  - Token scopes: 'repo'"
    echo "  ✓ Logged in to github.com account active-user (keyring)"
    echo "  - Active account: true"
    echo "  - Token scopes: 'public_repo'"
    exit 0
    ;;
  "auth setup-git") exit 0 ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );

  try {
    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      GIT_CONFIG_GLOBAL: gitConfig,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      PATH: `${shimDir}:${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
    });
    assert.equal(checkRes.exitCode, 0);
    assert.match(checkRes.stdout, /GITHUB_AUTH=missing_scope/);
    assert.match(checkRes.stdout, /GITHUB_GIT_CRED=missing/);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }

  // Now simulate read-only GITHUB_TOKEN shadowing a valid stored hosts.yml login
  const tmpHome2 = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-audit-shadow-'));
  const binDir2 = path.join(tmpHome2, '.local', 'bin');
  const libDir2 = path.join(tmpHome2, '.local', 'lib', 'ai-kit');
  const shimDir2 = path.join(tmpHome2, 'shims');
  const ghLog2 = path.join(tmpHome2, 'gh_shadow.log');
  const gitConfig2 = path.join(tmpHome2, '.gitconfig');
  fs.mkdirSync(shimDir2, { recursive: true });
  fs.mkdirSync(binDir2, { recursive: true });
  fs.writeFileSync(gitConfig2, '', 'utf8');

  fs.writeFileSync(
    path.join(shimDir2, 'gh'),
    `#!/usr/bin/env bash
echo "$*" >> "${ghLog2}"
case "$1 $2" in
  "--version ") echo "gh version 2.67.0" ;;
  "auth status")
    if [ -n "\${GITHUB_TOKEN:-}\${GH_TOKEN:-}" ]; then
      echo "github.com"
      echo "  ✓ Logged in to github.com account env-readonly (GITHUB_TOKEN)"
      echo "  - Token scopes: 'public_repo'"
      exit 0
    fi
    echo "github.com"
    echo "  ✓ Logged in to github.com account stored-user (keyring)"
    echo "  - Active account: true"
    echo "  - Token scopes: 'repo'"
    exit 0
    ;;
  "auth setup-git")
    git config --global credential.https://github.com.helper "!${shimDir2}/gh auth git-credential"
    exit 0
    ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );

  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });
  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end('\n');
    },
  });

  try {
    const res = await runInstall(['--only', 'gh'], {
      HOME: tmpHome2,
      GIT_CONFIG_GLOBAL: gitConfig2,
      BIN_DIR: binDir2,
      LIB_DIR: libDir2,
      PATH: `${shimDir2}:${binDir2}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      GITHUB_TOKEN: 'readonly-env-token',
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    assert.match(res.stdout, /GITHUB_AUTH=ok/);
    assert.match(res.stderr, /GITHUB_TOKEN\/GH_TOKEN/);
    const calls = fs.readFileSync(ghLog2, 'utf8');
    assert.doesNotMatch(calls, /auth login/);
    assert.doesNotMatch(calls, /auth refresh/);
    assert.match(calls, /auth setup-git/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome2, { recursive: true, force: true });
  }
});

test('Audit regression: verified bundle mode fails closed when SHA256SUMS entry is missing and falls back cleanly', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-audit-nosha-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const unverifiedBundle = makeTarGz({
    uv: { content: makeFakeExecutable('uv', 'UNVERIFIED'), mode: 0o755 },
    rtk: { content: makeFakeExecutable('rtk', 'UNVERIFIED'), mode: 0o755 },
  });
  const goodUvTar = makeTarGz({
    uv: { content: makeFakeExecutable('uv', '0.6.2-fallback'), mode: 0o755 },
  });
  const goodRtkTar = makeTarGz({
    rtk: { content: makeFakeExecutable('rtk', '0.10.2-fallback'), mode: 0o755 },
  });
  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });

  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/SHA256SUMS.txt': (_req, res) => {
      res.writeHead(200);
      res.end('# intentionally missing minimal-linux-x86_64.tar.gz\n');
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/minimal-linux-x86_64.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(unverifiedBundle);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end(
        [
          `linux-x86_64\tuv\t${srv.baseUrl}/assets/uv.tar.gz`,
          `linux-x86_64\trtk\t${srv.baseUrl}/assets/rtk.tar.gz`,
        ].join('\n') + '\n',
      );
    },
    '/assets/uv.tar.gz': (_req, res) => { res.writeHead(200); res.end(goodUvTar); },
    '/assets/rtk.tar.gz': (_req, res) => { res.writeHead(200); res.end(goodRtkTar); },
  });

  try {
    const res = await runInstall(['--minimal'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    assert.match(res.stderr, /missing SHA256SUMS entry/);
    assert.equal(
      execFileSync(path.join(binDir, 'uv'), ['--version'], { encoding: 'utf8' }).trim(),
      'uv 0.6.2-fallback',
    );
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('install.sh avoids /tmp for TMP_DIR by using same-FS BIN_PREFIX, cleans up on exit, and reports TMP_NOEXEC/BIN_NOEXEC', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-notmp-'));
  const binPrefix = path.join(tmpHome, '.local');
  const binDir = path.join(binPrefix, 'bin');
  const libDir = path.join(binPrefix, 'lib', 'ai-kit');

  const checkRes = await runInstall(['--check'], {
    HOME: tmpHome,
    BIN_DIR: binDir,
    LIB_DIR: libDir,
  });
  assert.equal(checkRes.exitCode, 0, checkRes.stderr);
  assert.match(checkRes.stdout, /TMP_NOEXEC=(yes|no)/);
  assert.match(checkRes.stdout, /BIN_NOEXEC=(yes|no)/);

  const customTar = makeTarGz({
    'bin/code-outline': { content: makeFakeExecutable('code-outline', '1.0.0'), mode: 0o755 },
    ...makeAiKitFiles('ai_kit'),
  });
  const srv = await startMockServer({
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/custom-tools.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(customTar);
    },
    '/kohama13135/antigravity-cloud-tools/releases/download/bundles-latest/urls.tsv': (_req, res) => {
      res.writeHead(200);
      res.end('\n');
    },
  });

  try {
    // Point TMPDIR at a nonexistent path so resolver uses BIN_PREFIX; verify no leftover .antigravity-tmp.* dirs
    const res = await runInstall(['--only', 'nonexistent-tool-skip-check'], {
      HOME: tmpHome,
      TMPDIR: path.join(tmpHome, 'does-not-exist'),
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res.exitCode, 0, res.stderr);
    const leftovers = fs
      .readdirSync(binPrefix)
      .filter((name) => name.startsWith('.antigravity-tmp.'));
    assert.equal(leftovers.length, 0, `Expected no leftover tmp dirs, found: ${leftovers.join(', ')}`);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('installCommands emits newline-free 1-line safe steps, separates --no-gh-login, and sanitizes unsafe git refs', async () => {
  const { buildOneLinerCommand, buildSafeStepCommands, sanitizeGitRef } = await import('./installCommands.ts');
  assert.equal(sanitizeGitRef('main; rm -rf /'), '');
  assert.equal(sanitizeGitRef('../evil'), '');
  assert.equal(sanitizeGitRef('v1.2.3-rc_1'), 'v1.2.3-rc_1');

  const steps = buildSafeStepCommands({
    platform: 'linux',
    mode: 'full',
    selectedTools: [],
    ref: 'main; touch /tmp/x',
    withSkill: false,
    fast: false,
    verify: false,
    noBundle: false,
    noGhLogin: false,
    noPkg: false,
    noLink: false,
    force: false,
    noRc: false,
    jobs: 'auto',
    useCache: false,
    downloadTarget: 'cache',
  });

  assert.equal(steps.length, 4);
  for (const s of steps) {
    assert.equal(/[\r\n]/.test(s.command), false, `Step ${s.id} must be single-line`);
    assert.doesNotMatch(s.command, /touch \/tmp\/x/);
  }
  assert.doesNotMatch(steps[0].command, /\/tmp\//);
  assert.match(steps[2].command, /--no-gh-login/);
  assert.match(
    steps[3].command,
    /^env -u GITHUB_TOKEN -u GH_TOKEN gh auth login --hostname github\.com --git-protocol https --scopes repo --web && env -u GITHUB_TOKEN -u GH_TOKEN gh auth setup-git --hostname github\.com$/,
  );

  const oneliner = buildOneLinerCommand({
    platform: 'linux',
    mode: 'full',
    selectedTools: [],
    ref: 'v0.2.0',
    withSkill: false,
    fast: false,
    verify: false,
    noBundle: false,
    noGhLogin: false,
    noPkg: false,
    noLink: false,
    force: false,
    noRc: false,
    jobs: 'auto',
    useCache: false,
    downloadTarget: 'cwd',
  });
  assert.equal(/[\r\n]/.test(oneliner), false);
  assert.match(oneliner, /\/v0\.2\.0\/install\.sh \| bash -s -- --full --ref v0\.2\.0 && export PATH="\$HOME\/\.local\/bin:\$PATH"$/);

  const sanitizedOnly = buildOneLinerCommand({
    platform: 'linux',
    mode: 'only',
    selectedTools: ['fzf', 'jq; rm -rf /', 'ouch'],
    ref: '',
    withSkill: false,
    fast: false,
    verify: false,
    noBundle: false,
    noGhLogin: false,
    noPkg: false,
    noNpm: true,
    noLink: false,
    force: false,
    noRc: false,
    jobs: 'auto',
    useCache: false,
    downloadTarget: 'cwd',
  });
  assert.match(sanitizedOnly, /--only fzf,ouch --no-npm && export PATH="\$HOME\/\.local\/bin:\$PATH"$/);
  assert.doesNotMatch(sanitizedOnly, /rm -rf/);
});

test('installCommands buildBundleDirectSteps emits 5 newline-free script-free steps with SHA256 verification and tier mapping', async () => {
  const { buildBundleDirectSteps } = await import('./installCommands.ts');
  const baseOpts = {
    platform: 'linux' as const,
    mode: 'full' as const,
    selectedTools: [],
    ref: 'main; touch /tmp/x',
    withSkill: false,
    fast: false,
    verify: false,
    noBundle: false,
    noGhLogin: false,
    noPkg: false,
    noLink: false,
    force: false,
    noRc: false,
    jobs: 'auto' as const,
    useCache: false,
    downloadTarget: 'cache' as const,
  };

  const fullSteps = buildBundleDirectSteps(baseOpts);
  assert.equal(fullSteps.length, 5);
  assert.deepEqual(
    fullSteps.map((s) => s.id),
    ['download', 'verify', 'extract', 'path', 'gh-auth'],
  );
  for (const s of fullSteps) {
    assert.equal(/[\r\n]/.test(s.command), false, `Step ${s.id} must be single-line`);
    assert.doesNotMatch(s.command, /touch \/tmp\/x/);
    assert.doesNotMatch(s.command, /install\.sh/);
  }
  assert.match(fullSteps[0].command, /full-linux-x86_64\.tar\.gz/);
  assert.match(fullSteps[0].command, /SHA256SUMS\.txt/);
  assert.match(fullSteps[1].command, /awk -v f="full-linux-x86_64\.tar\.gz".*sha256sum -c -/);
  assert.match(fullSteps[2].command, /\.bundle-meta\/ai_kit/);
  assert.match(fullSteps[2].command, /\$HOME\/\.local\/lib\/ai-kit\/ai_kit/);
  assert.match(fullSteps[2].command, /rm -rf "\$HOME\/\.local\/bin\/\.bundle-meta"/);
  assert.doesNotMatch(fullSteps[2].command, /SKILL\.md/);
  assert.equal(
    fullSteps[4].command,
    'env -u GITHUB_TOKEN -u GH_TOKEN gh auth login --hostname github.com --git-protocol https --scopes repo --web && env -u GITHUB_TOKEN -u GH_TOKEN gh auth setup-git --hostname github.com',
  );

  const aiStudioSteps = buildBundleDirectSteps({
    ...baseOpts,
    mode: 'ai-studio',
    downloadTarget: 'cwd',
    withSkill: true,
  });
  assert.match(aiStudioSteps[0].command, /slim-linux-x86_64\.tar\.gz -o "\.\/slim-linux-x86_64\.tar\.gz"/);
  assert.match(aiStudioSteps[1].command, /awk -v f="slim-linux-x86_64\.tar\.gz".*\| sha256sum -c -$/);
  assert.match(aiStudioSteps[2].command, /SKILL\.md/);
  assert.match(aiStudioSteps[2].command, /\$HOME\/\.agents\/skills\/cloud-token-tools\/SKILL\.md/);

  const onlySteps = buildBundleDirectSteps({ ...baseOpts, mode: 'only' });
  assert.match(onlySteps[0].command, /full-linux-x86_64\.tar\.gz/);

  const homeSteps = buildBundleDirectSteps({ ...baseOpts, downloadTarget: 'cwd' }, { layout: 'home' });
  assert.equal(homeSteps.length, 5);
  assert.match(homeSteps[0].command, /full-home-linux-x86_64\.tar\.gz/);
  assert.equal(homeSteps[2].command, 'mkdir -p "$HOME/.local/agct" && tar -xzf "./full-home-linux-x86_64.tar.gz" -C "$HOME/.local/agct"');
  assert.equal(homeSteps[3].command, 'export PATH="$HOME/.local/agct/.local/bin:$PATH" && agct doctor');
  assert.equal(homeSteps[4].command, 'agct auth');
});

test('installCommands buildCompactBundleCommand executes cleanly in bash, verifies SHA256 strictly, moves ai_kit/SKILL.md, and cleans temp files', async () => {
  const { buildCompactBundleCommand } = await import('./installCommands.ts');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-compact-'));
  const bundleBuf = makeTarGz({
    'hello-cli': { content: makeFakeExecutable('hello-cli', '2.0.0'), mode: 0o755 },
    '.bundle-meta/ai_kit/__init__.py': { content: '# ai_kit\n' },
    '.bundle-meta/SKILL.md': { content: '# skill\n' },
  });
  const goodSha = crypto.createHash('sha256').update(bundleBuf).digest('hex');

  const srv = await startMockServer({
    '/full-linux-x86_64.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(bundleBuf);
    },
    '/SHA256SUMS.txt': (_req, res) => {
      res.writeHead(200);
      res.end(`${goodSha}  full-linux-x86_64.tar.gz\n`);
    },
    '/bad/full-linux-x86_64.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(bundleBuf);
    },
    '/bad/SHA256SUMS.txt': (_req, res) => {
      res.writeHead(200);
      res.end(`${'0'.repeat(64)}  full-linux-x86_64.tar.gz\n`);
    },
    '/missing/full-linux-x86_64.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(bundleBuf);
    },
    '/missing/SHA256SUMS.txt': (_req, res) => {
      res.writeHead(200);
      res.end(`${goodSha}  other-linux-x86_64.tar.gz\n`);
    },
  });

  const baseOpts = {
    platform: 'linux' as const,
    mode: 'full' as const,
    selectedTools: [],
    ref: '',
    withSkill: true,
    fast: false,
    verify: false,
    noBundle: false,
    noGhLogin: false,
    noPkg: false,
    noLink: false,
    force: false,
    noRc: false,
    jobs: 'auto' as const,
    useCache: false,
    downloadTarget: 'cache' as const,
  };

  try {
    const okCmd = buildCompactBundleCommand(baseOpts, {
      verify: true,
      includeGhAuth: false,
      bundleBaseUrl: srv.baseUrl,
    });
    assert.equal(/[\r\n]/.test(okCmd), false);
    assert.doesNotMatch(okCmd, /install\.sh/);
    assert.doesNotMatch(okCmd, /\/tmp\//);

    await new Promise<void>((resolve, reject) => {
      execFile(
        'bash',
        ['-c', `${okCmd} && command -v hello-cli`],
        { env: { ...process.env, HOME: tmpHome }, encoding: 'utf8', timeout: 10000 },
        (err, stdout, stderr) => {
          if (err) {
            reject(new Error(`${err.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
            return;
          }
          assert.match(stdout, /\.local\/bin\/hello-cli/);
          resolve();
        },
      );
    });

    assert.equal(fs.existsSync(path.join(tmpHome, '.local', 'lib', 'ai-kit', 'ai_kit', '__init__.py')), true);
    assert.equal(fs.existsSync(path.join(tmpHome, '.agents', 'skills', 'cloud-token-tools', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(tmpHome, '.local', 'bin', '.bundle-meta')), false);
    assert.equal(fs.existsSync(path.join(tmpHome, '.cache', 'agct', 'full-linux-x86_64.tar.gz')), false);
    assert.equal(fs.existsSync(path.join(tmpHome, '.cache', 'agct', 'SHA256SUMS.txt')), false);

    // Corrupted checksum must fail closed
    const badCmd = buildCompactBundleCommand(baseOpts, {
      verify: true,
      bundleBaseUrl: `${srv.baseUrl}/bad`,
    });
    const badFailed = await new Promise<boolean>((resolve) => {
      execFile('bash', ['-c', badCmd], { env: { ...process.env, HOME: tmpHome } }, (err) => {
        resolve(Boolean(err));
      });
    });
    assert.equal(badFailed, true, 'bad SHA256 must fail closed');

    // Missing checksum entry must also fail closed
    const missingCmd = buildCompactBundleCommand(baseOpts, {
      verify: true,
      bundleBaseUrl: `${srv.baseUrl}/missing`,
    });
    const missingFailed = await new Promise<boolean>((resolve) => {
      execFile('bash', ['-c', missingCmd], { env: { ...process.env, HOME: tmpHome } }, (err) => {
        resolve(Boolean(err));
      });
    });
    assert.equal(missingFailed, true, 'missing SHA256 entry must fail closed');

    // Unverified shortest mode and optional gh auth flag
    const shortNoGh = buildCompactBundleCommand(
      { ...baseOpts, withSkill: false },
      { verify: false, includeGhAuth: false, bundleBaseUrl: srv.baseUrl },
    );
    assert.equal(shortNoGh.length < okCmd.length, true);
    assert.doesNotMatch(shortNoGh, /SHA256SUMS\.txt/);

    const shortWithGh = buildCompactBundleCommand(
      { ...baseOpts, withSkill: false },
      { verify: false, includeGhAuth: true },
    );
    assert.equal(/[\r\n]/.test(shortWithGh), false);
    assert.doesNotMatch(shortWithGh, /SHA256SUMS\.txt/);
    assert.match(shortWithGh, /env -u GITHUB_TOKEN -u GH_TOKEN gh auth login --hostname github\.com --git-protocol https --scopes repo --web/);
    assert.match(shortWithGh, /env -u GITHUB_TOKEN -u GH_TOKEN gh auth setup-git --hostname github\.com/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('build-home-bundle.sh + home-layout compact command + agct (doctor, auth, finalize) work end-to-end with zero post-processing', async () => {
  const { buildCompactBundleCommand } = await import('./installCommands.ts');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-home-e2e-'));
  const workDir = path.join(tmpRoot, 'build');
  const testHome = path.join(tmpRoot, 'home');
  const shimDir = path.join(tmpRoot, 'shims');
  const ghLog = path.join(tmpRoot, 'gh.log');
  const gitConfig = path.join(testHome, '.gitconfig');
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(testHome, { recursive: true });
  fs.mkdirSync(shimDir, { recursive: true });
  fs.writeFileSync(gitConfig, '[credential "https://github.com"]\n\thelper = !gh auth git-credential\n\thelper =\n', 'utf8');

  const legacyPath = path.join(workDir, 'full-linux-x86_64.tar.gz');
  const homeBundlePath = path.join(workDir, 'full-home-linux-x86_64.tar.gz');
  const sumsPath = path.join(workDir, 'SHA256SUMS.txt');

  // Legacy bundle with non-portable peek-data wrapper, .bundle-meta/ai_kit, and SKILL.md
  const legacyBuf = makeTarGz({
    'hello-cli': { content: makeFakeExecutable('hello-cli', '3.0.0'), mode: 0o755 },
    'peek-data': { content: '#!/usr/bin/env python3\nprint("old")\n', mode: 0o755 },
    ...makeAiKitFiles('.bundle-meta/ai_kit'),
    '.bundle-meta/SKILL.md': { content: '# Home Skill\n' },
  });
  fs.writeFileSync(legacyPath, legacyBuf);

  const buildScript = path.resolve(process.cwd(), 'scripts', 'build-home-bundle.sh');
  const agctSrc = path.resolve(process.cwd(), 'bin', 'agct');
  execFileSync(
    'bash',
    [buildScript, '--input', legacyPath, '--output', homeBundlePath, '--agct', agctSrc, '--sums', sumsPath],
    { encoding: 'utf8' },
  );

  const homeBundleBuf = fs.readFileSync(homeBundlePath);
  const sumsTxt = fs.readFileSync(sumsPath, 'utf8');
  assert.match(sumsTxt, /^[0-9a-f]{64}  full-home-linux-x86_64\.tar\.gz$/m);

  // Mock gh CLI: initially shadowed by GITHUB_TOKEN or missing repo scope -> refresh upgrades to repo -> setup-git writes helper
  const upgradedFlag = path.join(tmpRoot, 'upgraded');
  fs.writeFileSync(
    path.join(shimDir, 'gh'),
    `#!/usr/bin/env bash
echo "TOK=\${GITHUB_TOKEN:-unset}:\${GH_TOKEN:-unset} ARGS=$*" >> "${ghLog}"
case "$1 $2" in
  "auth status")
    echo "github.com"
    echo "  ✓ Logged in to github.com account user1 (keyring)"
    echo "  - Active account: true"
    if [ -f "${upgradedFlag}" ] && [ -z "\${GITHUB_TOKEN:-}\${GH_TOKEN:-}" ]; then
      echo "  - Token scopes: 'repo', 'gist'"
    else
      echo "  - Token scopes: 'public_repo', 'repo:status'"
    fi
    exit 0
    ;;
  "auth refresh")
    : > "${upgradedFlag}"
    exit 0
    ;;
  "auth setup-git")
    git config --global --replace-all credential.https://github.com.helper "!${shimDir}/gh auth git-credential"
    exit 0
    ;;
  *) exit 0 ;;
esac
`,
    { mode: 0o755 },
  );

  const srv = await startMockServer({
    '/full-home-linux-x86_64.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(homeBundleBuf);
    },
    '/SHA256SUMS.txt': (_req, res) => {
      res.writeHead(200);
      res.end(sumsTxt);
    },
  });

  try {
    const homeCmd = buildCompactBundleCommand(
      {
        platform: 'linux',
        mode: 'full',
        selectedTools: [],
        ref: '',
        withSkill: false,
        fast: false,
        verify: false,
        noBundle: false,
        noGhLogin: false,
        noPkg: false,
        noLink: false,
        force: false,
        noRc: false,
        jobs: 'auto',
        useCache: false,
        downloadTarget: 'cwd',
      },
      {
        layout: 'home',
        verify: true,
        includeGhAuth: true,
        bundleBaseUrl: srv.baseUrl,
      },
    );
    assert.equal(/[\r\n]/.test(homeCmd), false);
    assert.doesNotMatch(homeCmd, /\.bundle-meta/);
    assert.doesNotMatch(homeCmd, /-C ~/);
    assert.match(homeCmd, /tar -xzf "\$F" -C "\$T" && rm -f "\$F" SHA256SUMS\.txt && export PATH="\$T\/\.local\/bin:\$PATH" && agct auth$/);

    const runDir = path.join(tmpRoot, 'cwd');
    fs.mkdirSync(runDir, { recursive: true });
    const out = await new Promise<string>((resolve, reject) => {
      execFile(
        'bash',
        ['-c', `${homeCmd} && peek-data && agct doctor`],
        {
          cwd: runDir,
          env: {
            ...process.env,
            HOME: testHome,
            GIT_CONFIG_GLOBAL: gitConfig,
            GITHUB_TOKEN: 'readonly-token',
            PATH: `${shimDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
          },
          encoding: 'utf8',
          timeout: 15000,
        },
        (err, stdout, stderr) => {
          if (err) {
            reject(new Error(`${err.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
            return;
          }
          resolve(stdout);
        },
      );
    });

    assert.match(out, /peek-data 1\.0\.0/);
    assert.match(out, /AI_KIT=ok/);
    assert.match(out, /ON_PATH=yes/);
    assert.match(out, /GITHUB_GIT_CRED=ok/);
    assert.match(out, new RegExp(`BIN_DIR=${path.join(testHome, '.local', 'agct', '.local', 'bin').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    fs.mkdirSync(path.join(testHome, '.local', 'bin'), { recursive: true });
    const docWithExistingLocalBin = execFileSync(
      'python3',
      [path.join(testHome, '.local', 'agct', '.local', 'bin', 'agct'), 'doctor'],
      { env: { ...process.env, HOME: testHome, BIN_DIR: undefined, PATH: `${path.join(testHome, '.local', 'agct', '.local', 'bin')}:${shimDir}:${process.env.PATH ?? '/usr/bin:/bin'}` }, encoding: 'utf8' },
    );
    assert.match(docWithExistingLocalBin, new RegExp(`BIN_DIR=${path.join(testHome, '.local', 'agct', '.local', 'bin').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.equal(fs.existsSync(path.join(testHome, '.local', 'agct', '.local', 'bin', '.bundle-meta')), false);
    assert.equal(fs.existsSync(path.join(testHome, '.local', 'agct', '.agents', 'skills', 'cloud-token-tools', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(runDir, 'full-home-linux-x86_64.tar.gz')), false);
    assert.equal(fs.existsSync(path.join(runDir, 'SHA256SUMS.txt')), false);

    const ghCalls = fs.readFileSync(ghLog, 'utf8');
    assert.match(ghCalls, /TOK=unset:unset ARGS=auth refresh --hostname github\.com --scopes repo/);
    assert.match(ghCalls, /TOK=unset:unset ARGS=auth setup-git --hostname github\.com/);

    // Also test agct finalize on a legacy .bundle-meta layout
    const legacyHome = path.join(tmpRoot, 'legacy-home');
    const legacyBin = path.join(legacyHome, '.local', 'bin');
    fs.mkdirSync(path.join(legacyBin, '.bundle-meta', 'ai_kit'), { recursive: true });
    fs.writeFileSync(path.join(legacyBin, '.bundle-meta', 'ai_kit', '__init__.py'), '# ok\n');
    fs.writeFileSync(path.join(legacyBin, '.bundle-meta', 'SKILL.md'), '# skill\n');
    const finOut = execFileSync(
      'python3',
      [agctSrc, 'finalize', '--bin-dir', legacyBin, '--lib-dir', path.join(legacyHome, '.local', 'lib', 'ai-kit'), '--skill-dir', path.join(legacyHome, '.agents', 'skills', 'cloud-token-tools'), '--with-skill'],
      { encoding: 'utf8' },
    );
    assert.match(finOut, /FINALIZE_OK.*ai_kit=moved.*skill=installed/);
    assert.equal(fs.existsSync(path.join(legacyBin, '.bundle-meta')), false);
    assert.equal(fs.existsSync(path.join(legacyHome, '.local', 'lib', 'ai-kit', 'ai_kit', '__init__.py')), true);
    assert.equal(fs.existsSync(path.join(legacyHome, '.agents', 'skills', 'cloud-token-tools', 'SKILL.md')), true);
  } finally {
    await srv.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('agct setup/install/update: SHA256 fail-closed, instant up-to-date skip, tar traversal defense, shell rc idempotency, token-file stdin auth, and buildAgctBootstrapCommand', async () => {
  const { buildAgctBootstrapCommand } = await import('./installCommands.ts');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agct-allinone-'));
  const testHome = path.join(tmpRoot, 'home');
  const binDir = path.join(testHome, '.local', 'bin');
  const libDir = path.join(testHome, '.local', 'lib', 'ai-kit');
  const skillDir = path.join(testHome, '.agents', 'skills', 'cloud-token-tools');
  const cacheDir = path.join(testHome, '.cache', 'agct');
  const shimDir = path.join(tmpRoot, 'shims');
  const ghLog = path.join(tmpRoot, 'gh.log');
  const tokenFile = path.join(tmpRoot, 'pat.txt');
  const gitConfig = path.join(testHome, '.gitconfig');
  fs.mkdirSync(testHome, { recursive: true });
  fs.mkdirSync(shimDir, { recursive: true });
  fs.writeFileSync(gitConfig, '', 'utf8');
  fs.writeFileSync(tokenFile, 'github_pat_test_secret_12345\n', 'utf8');

  const legacyBundle = makeTarGz({
    'fast-cli': { content: makeFakeExecutable('fast-cli', '4.2.0'), mode: 0o755 },
    ...makeAiKitFiles('.bundle-meta/ai_kit'),
    '.bundle-meta/SKILL.md': { content: '# AGCT Skill\n' },
  });
  const legacySha = crypto.createHash('sha256').update(legacyBundle).digest('hex');

  // Craft a malicious tar.gz containing a path-traversal entry (`../pwned`)
  const evilTarPath = path.join(tmpRoot, 'evil.tar.gz');
  execFileSync(
    'python3',
    [
      '-c',
      `import io, sys, tarfile
with tarfile.open(sys.argv[1], 'w:gz') as tf:
    data = b'pwned'
    ti = tarfile.TarInfo('../pwned')
    ti.size = len(data)
    tf.addfile(ti, io.BytesIO(data))
`,
      evilTarPath,
    ],
  );
  const evilBuf = fs.readFileSync(evilTarPath);
  const evilSha = crypto.createHash('sha256').update(evilBuf).digest('hex');

  let bundleDownloads = 0;
  const srv = await startMockServer({
    '/SHA256SUMS.txt': (_req, res) => {
      res.writeHead(200);
      res.end(`${legacySha}  full-linux-x86_64.tar.gz\n`);
    },
    '/full-linux-x86_64.tar.gz': (_req, res) => {
      bundleDownloads += 1;
      res.writeHead(200);
      res.end(legacyBundle);
    },
    '/evil/SHA256SUMS.txt': (_req, res) => {
      res.writeHead(200);
      res.end(`${evilSha}  full-linux-x86_64.tar.gz\n`);
    },
    '/evil/full-linux-x86_64.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(evilBuf);
    },
  });

  // Mock gh supporting `--with-token` via stdin (asserting token never appears in argv)
  const loggedInFlag = path.join(tmpRoot, 'gh_ok');
  fs.writeFileSync(
    path.join(shimDir, 'gh'),
    `#!/usr/bin/env bash
echo "ARGV=$*" >> "${ghLog}"
case "$1 $2" in
  "auth login")
    tok="$(cat)"
    if [ "$tok" = "github_pat_test_secret_12345" ]; then
      : > "${loggedInFlag}"
      exit 0
    fi
    exit 1
    ;;
  "auth status")
    if [ -f "${loggedInFlag}" ]; then
      echo "github.com"
      echo "  ✓ Logged in to github.com account patuser (keyring)"
      exit 0
    fi
    exit 1
    ;;
  "api --hostname")
    [ -f "${loggedInFlag}" ] && exit 0 || exit 1
    ;;
  "auth setup-git")
    git config --global --replace-all credential.https://github.com.helper "!${shimDir}/gh auth git-credential"
    exit 0
    ;;
  *) exit 0 ;;
esac
`,
    { mode: 0o755 },
  );

  const agctSrc = path.resolve(process.cwd(), 'bin', 'agct');
  const envBase = {
    ...process.env,
    HOME: testHome,
    GIT_CONFIG_GLOBAL: gitConfig,
    PATH: `${binDir}:${shimDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
  };

  try {
    // 1. agct setup installs legacy bundle cleanly, moves ai_kit/SKILL.md, updates ~/.bashrc, and logs in via token-file stdin
    const setupOut = await new Promise<string>((resolve, reject) => {
      execFile(
        'python3',
        [
          agctSrc,
          'setup',
          'full',
          '--bin-dir',
          binDir,
          '--lib-dir',
          libDir,
          '--skill-dir',
          skillDir,
          '--cache-dir',
          cacheDir,
          '--bundle-base',
          srv.baseUrl,
          '--with-skill',
          '--token-file',
          tokenFile,
        ],
        { env: envBase, encoding: 'utf8', timeout: 15000 },
        (err, stdout, stderr) => {
          if (err) reject(new Error(`${err.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
          else resolve(stdout);
        },
      );
    });
    assert.match(setupOut, /antigravity-cloud-tools \(full, legacy\) installed/);
    assert.match(setupOut, /GITHUB_AUTH=ok/);
    assert.match(setupOut, /GITHUB_GIT_CRED=ok/);
    assert.equal(bundleDownloads, 1);
    assert.equal(execFileSync(path.join(binDir, 'fast-cli'), ['--version'], { encoding: 'utf8' }).trim(), 'fast-cli 4.2.0');
    assert.equal(execFileSync(path.join(binDir, 'peek-data'), [], { encoding: 'utf8' }).trim(), 'peek-data 1.0.0');
    assert.equal(fs.existsSync(path.join(skillDir, 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(binDir, 'agct')), true);

    const ghLogText = fs.readFileSync(ghLog, 'utf8');
    assert.doesNotMatch(ghLogText, /github_pat_test_secret_12345/, 'token must never be passed on argv');
    assert.match(ghLogText, /ARGV=auth login --hostname github\.com --git-protocol https --with-token/);

    // 2. Second run (`agct update`) skips download completely via SHA256 match and keeps ~/.bashrc idempotent
    const updateOut = await new Promise<string>((resolve, reject) => {
      execFile(
        'python3',
        [
          agctSrc,
          'update',
          'full',
          '--bin-dir',
          binDir,
          '--lib-dir',
          libDir,
          '--cache-dir',
          cacheDir,
          '--bundle-base',
          srv.baseUrl,
        ],
        { env: envBase, encoding: 'utf8', timeout: 10000 },
        (err, stdout, stderr) => {
          if (err) reject(new Error(`${err.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
          else resolve(stdout);
        },
      );
    });
    assert.match(updateOut, /already up-to-date/);
    assert.equal(bundleDownloads, 1, 'update must not re-download unchanged bundle');

    const bashrcMatches = (fs.readFileSync(path.join(testHome, '.bashrc'), 'utf8').match(/\$HOME\/\.local\/bin/g) ?? []).length;
    assert.equal(bashrcMatches, 1, '.bashrc PATH entry must be idempotent');

    // 3. agct doctor --json outputs valid structured diagnostics
    const docJson = execFileSync(
      'python3',
      [agctSrc, 'doctor', '--bin-dir', binDir, '--lib-dir', libDir, '--json'],
      { env: envBase, encoding: 'utf8' },
    );
    const doc = JSON.parse(docJson) as Record<string, unknown>;
    assert.equal(doc.INSTALLED_MODE, 'full');
    assert.equal(doc.AI_KIT, 'ok');
    assert.equal(doc.GITHUB_AUTH, 'ok');
    assert.equal(doc.GITHUB_GIT_CRED, 'ok');

    // 4. Tar path-traversal archive must be rejected before writing outside target
    const evilFailed = await new Promise<boolean>((resolve) => {
      execFile(
        'python3',
        [
          agctSrc,
          'install',
          'full',
          '--force',
          '--bin-dir',
          binDir,
          '--lib-dir',
          libDir,
          '--cache-dir',
          cacheDir,
          '--bundle-base',
          `${srv.baseUrl}/evil`,
        ],
        { env: envBase, encoding: 'utf8', timeout: 10000 },
        (err) => resolve(Boolean(err)),
      );
    });
    assert.equal(evilFailed, true, 'tar traversal archive must fail');
    assert.equal(fs.existsSync(path.join(testHome, '.local', 'pwned')), false);

    // 5. buildAgctBootstrapCommand emits single-line command and sanitizes refs
    const boot = buildAgctBootstrapCommand(
      {
        platform: 'linux',
        mode: 'ai-studio',
        selectedTools: [],
        ref: 'main; rm -rf /',
        withSkill: true,
        fast: false,
        verify: false,
        noBundle: false,
        noGhLogin: false,
        noPkg: false,
        noLink: false,
        force: false,
        noRc: false,
        jobs: 'auto',
        useCache: false,
        downloadTarget: 'cache',
      },
      { includeGhAuth: true, verify: true },
    );
    assert.equal(/[\r\n]/.test(boot), false);
    assert.doesNotMatch(boot, /rm -rf/);
    assert.match(boot, /\/main\/bin\/agct/);
    assert.match(boot, /agct" setup slim --with-skill && export PATH="\$HOME\/\.local\/bin:\$PATH"$/);
  } finally {
    await srv.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('buildUniversalInstallCommand auto-detects legacy vs home bundle, skips download when up-to-date, and fails closed on bad SHA256', async () => {
  const { buildUniversalInstallCommand } = await import('./installCommands.ts');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-universal-'));
  const testHome = path.join(tmpRoot, 'home');
  const cwdDir = path.join(tmpRoot, 'cwd');
  fs.mkdirSync(testHome, { recursive: true });
  fs.mkdirSync(cwdDir, { recursive: true });

  const legacyBuf = makeTarGz({
    'u-cli': { content: makeFakeExecutable('u-cli', '1.0.0-legacy'), mode: 0o755 },
    '.bundle-meta/ai_kit/__init__.py': { content: '# legacy ai_kit\n' },
    '.bundle-meta/SKILL.md': { content: '# legacy skill\n' },
  });
  const legacySha = crypto.createHash('sha256').update(legacyBuf).digest('hex');

  const homeBuf = makeTarGz({
    '.local/bin/u-cli': { content: makeFakeExecutable('u-cli', '2.0.0-home'), mode: 0o755 },
    '.local/lib/ai-kit/ai_kit/__init__.py': { content: '# home ai_kit\n' },
    '.agents/skills/cloud-token-tools/SKILL.md': { content: '# home skill\n' },
  });
  const homeSha = crypto.createHash('sha256').update(homeBuf).digest('hex');

  let legacyHits = 0;
  let homeHits = 0;
  let advertiseHome = false;
  let corruptHomeSha = false;

  const srv = await startMockServer({
    '/SHA256SUMS.txt': (_req, res) => {
      res.writeHead(200);
      const lines = [`${legacySha}  full-linux-x86_64.tar.gz`];
      if (advertiseHome) {
        lines.push(`${corruptHomeSha ? '0'.repeat(64) : homeSha}  full-home-linux-x86_64.tar.gz`);
      }
      res.end(lines.join('\n') + '\n');
    },
    '/full-linux-x86_64.tar.gz': (_req, res) => {
      legacyHits += 1;
      res.writeHead(200);
      res.end(legacyBuf);
    },
    '/full-home-linux-x86_64.tar.gz': (_req, res) => {
      homeHits += 1;
      res.writeHead(200);
      res.end(homeBuf);
    },
  });

  const baseOpts = {
    platform: 'linux' as const,
    mode: 'full' as const,
    selectedTools: [],
    ref: '',
    withSkill: true,
    fast: false,
    verify: false,
    noBundle: false,
    noGhLogin: false,
    noPkg: false,
    noLink: false,
    force: false,
    noRc: false,
    jobs: 'auto' as const,
    useCache: false,
    downloadTarget: 'cache' as const,
  };

  const runBash = (cmd: string, cwd = cwdDir) =>
    new Promise<string>((resolve, reject) => {
      execFile(
        'bash',
        ['-c', cmd],
        { cwd, env: { ...process.env, HOME: testHome }, encoding: 'utf8', timeout: 10000 },
        (err, stdout, stderr) => {
          if (err) reject(new Error(`${err.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
          else resolve(stdout);
        },
      );
    });

  try {
    const cmd = buildUniversalInstallCommand(baseOpts, { bundleBaseUrl: srv.baseUrl });
    assert.equal(/[\r\n]/.test(cmd), false);
    assert.doesNotMatch(cmd, /install\.sh/);
    assert.doesNotMatch(cmd, /\/tmp\//);

    // 1. Today (legacy only): downloads legacy bundle once, moves ai_kit & SKILL.md, cleans .bundle-meta & cache
    const out1 = await runBash(`${cmd} && u-cli --version`);
    assert.match(out1, /u-cli 1\.0\.0-legacy/);
    assert.equal(legacyHits, 1);
    assert.equal(homeHits, 0);
    assert.equal(fs.existsSync(path.join(testHome, '.local', 'lib', 'ai-kit', 'ai_kit', '__init__.py')), true);
    assert.equal(fs.existsSync(path.join(testHome, '.agents', 'skills', 'cloud-token-tools', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(testHome, '.local', 'bin', '.bundle-meta')), false);
    assert.equal(fs.existsSync(path.join(testHome, '.cache', 'agct', 'full-linux-x86_64.tar.gz')), false);

    // 2. Re-run with unchanged SHA256SUMS: instant skip (zero new downloads!)
    await runBash(cmd);
    assert.equal(legacyHits, 1, 'identical SHA256 must skip re-download');
    assert.equal(homeHits, 0);

    // 3. Home bundle becomes available with corrupted SHA256: MUST fail closed (never fall back to legacy!)
    advertiseHome = true;
    corruptHomeSha = true;
    let failedClosed = false;
    try {
      await runBash(cmd);
    } catch {
      failedClosed = true;
    }
    assert.equal(failedClosed, true, 'corrupt home bundle SHA256 must fail closed');
    assert.equal(legacyHits, 1, 'must not silently fall back to legacy on bad SHA256');
    assert.equal(homeHits, 1);

    // 4. Home bundle valid SHA256: SAME command auto-upgrades to home bundle, then skips on next run
    corruptHomeSha = false;
    const out2 = await runBash(`${cmd} && u-cli --version`);
    assert.match(out2, /u-cli 2\.0\.0-home/);
    assert.equal(homeHits, 2);

    await runBash(cmd);
    assert.equal(homeHits, 2, 're-run after home upgrade must skip download');

    // 5. cwd target must not delete cwd directory and --force re-downloads
    const cwdForceCmd = buildUniversalInstallCommand(
      { ...baseOpts, downloadTarget: 'cwd', force: true },
      { bundleBaseUrl: srv.baseUrl },
    );
    fs.writeFileSync(path.join(cwdDir, 'keep.txt'), 'keep');
    await runBash(cwdForceCmd, cwdDir);
    assert.equal(homeHits, 3, '--force must re-download');
    assert.equal(fs.existsSync(path.join(cwdDir, 'keep.txt')), true, 'cwd files must remain intact');
    assert.equal(fs.existsSync(path.join(cwdDir, 'full-home-linux-x86_64.tar.gz')), false);
  } finally {
    await srv.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('buildPinnedBundleCommand generates ultra-short verified commands for short-home and legacy bundles, validates inputs strictly, and fails closed on tampering', async () => {
  const { buildPinnedBundleCommand, buildDockerRunCommand } = await import('./installCommands.ts');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-pinned-'));
  const testHome = path.join(tmpRoot, 'home');
  const cwdDir = path.join(tmpRoot, 'cwd');
  fs.mkdirSync(testHome, { recursive: true });
  fs.mkdirSync(cwdDir, { recursive: true });

  const shortHomeBuf = makeTarGz({
    '.local/bin/pin-cli': { content: makeFakeExecutable('pin-cli', '9.0.0-short'), mode: 0o755 },
    '.local/lib/ai-kit/ai_kit/__init__.py': { content: '# short ai_kit\n' },
  });
  const shortHomeSha = crypto.createHash('sha256').update(shortHomeBuf).digest('hex');

  const legacyBuf = makeTarGz({
    'pin-legacy': { content: makeFakeExecutable('pin-legacy', '1.0.0-leg'), mode: 0o755 },
    '.bundle-meta/ai_kit/__init__.py': { content: '# leg ai_kit\n' },
    '.bundle-meta/SKILL.md': { content: '# leg skill\n' },
  });
  const legacySha = crypto.createHash('sha256').update(legacyBuf).digest('hex');

  let tamper = false;
  const srv = await startMockServer({
    '/full.tgz': (_req, res) => {
      res.writeHead(200);
      res.end(tamper ? Buffer.from('corrupted') : shortHomeBuf);
    },
    '/full-linux-x86_64.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(legacyBuf);
    },
  });

  const baseOpts = {
    platform: 'linux' as const,
    mode: 'full' as const,
    selectedTools: [],
    ref: '',
    withSkill: true,
    fast: false,
    verify: false,
    noBundle: false,
    noGhLogin: false,
    noPkg: false,
    noLink: false,
    force: false,
    noRc: false,
    jobs: 'auto' as const,
    useCache: false,
    downloadTarget: 'cache' as const,
  };

  try {
    // Input validation rejects malformed hashes, path traversal filenames, and unsafe base URLs
    assert.equal(buildPinnedBundleCommand(baseOpts, { bundleFile: 'full.tgz', sha256: 'not-a-hash', layout: 'short-home' }), null);
    assert.equal(buildPinnedBundleCommand(baseOpts, { bundleFile: '../evil.tgz', sha256: shortHomeSha, layout: 'short-home' }), null);
    assert.equal(buildPinnedBundleCommand(baseOpts, { bundleFile: 'full.tgz;rm -rf /', sha256: shortHomeSha, layout: 'short-home' }), null);
    assert.equal(buildPinnedBundleCommand(baseOpts, { bundleFile: 'full.tgz', sha256: shortHomeSha, layout: 'short-home', bundleBaseUrl: 'http://evil.example' }), null);

    // Production short-home command is still much shorter than universal fallback and never extracts to ~
    const prodShort = buildPinnedBundleCommand(baseOpts, { bundleFile: 'full.tgz', sha256: shortHomeSha, layout: 'short-home' });
    assert.ok(prodShort);
    assert.equal(/[\r\n]/.test(prodShort), false);
    assert.doesNotMatch(prodShort, /-C ~/);
    assert.equal(prodShort.length < 400, true, `Expected < 400 chars, got ${prodShort.length}`);

    // Real bash execution on short-home bundle succeeds and cleans archive
    const runBash = (cmd: string) =>
      new Promise<string>((resolve, reject) => {
        execFile(
          'bash',
          ['-c', cmd],
          { cwd: cwdDir, env: { ...process.env, HOME: testHome }, encoding: 'utf8', timeout: 10000 },
          (err, stdout, stderr) => {
            if (err) reject(new Error(`${err.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
            else resolve(stdout);
          },
        );
      });
    const shortCmd = buildPinnedBundleCommand(baseOpts, {
      bundleFile: 'full.tgz',
      sha256: shortHomeSha,
      layout: 'short-home',
      bundleBaseUrl: srv.baseUrl,
    });
    assert.ok(shortCmd);
    const out1 = await runBash(`${shortCmd} && pin-cli --version`);
    assert.match(out1, /pin-cli 9\.0\.0-short/);
    assert.equal(fs.existsSync(path.join(testHome, '.cache', 'agct', 'full.tgz')), false);

    // Tampered archive MUST fail closed
    tamper = true;
    let tamperFailed = false;
    try {
      await runBash(shortCmd);
    } catch {
      tamperFailed = true;
    }
    assert.equal(tamperFailed, true, 'tampered archive must fail closed');

    // Legacy pinned command moves ai_kit & SKILL.md and deletes .bundle-meta & archive
    const legCmd = buildPinnedBundleCommand(
      { ...baseOpts, downloadTarget: 'cwd' },
      {
        bundleFile: 'full-linux-x86_64.tar.gz',
        sha256: legacySha,
        layout: 'legacy',
        bundleBaseUrl: srv.baseUrl,
      },
    );
    assert.ok(legCmd);
    fs.writeFileSync(path.join(cwdDir, 'keep.txt'), 'ok');
    const out2 = await runBash(`${legCmd} && pin-legacy --version`);
    assert.match(out2, /pin-legacy 1\.0\.0-leg/);
    assert.equal(fs.existsSync(path.join(testHome, '.local', 'lib', 'ai-kit', 'ai_kit', '__init__.py')), true);
    assert.equal(fs.existsSync(path.join(testHome, '.agents', 'skills', 'cloud-token-tools', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(testHome, '.local', 'bin', '.bundle-meta')), false);
    assert.equal(fs.existsSync(path.join(cwdDir, 'keep.txt')), true);
    assert.equal(fs.existsSync(path.join(cwdDir, 'full-linux-x86_64.tar.gz')), false);

    // Docker helper maps ai-studio -> slim
    assert.match(buildDockerRunCommand({ mode: 'ai-studio' }), /ghcr\.io\/kohama13135\/antigravity-cloud-tools:slim$/);
    assert.match(buildDockerRunCommand({ mode: 'full' }), /ghcr\.io\/kohama13135\/antigravity-cloud-tools:full$/);

    // Policy-safe constraints: default install commands contain no gh auth, no env -u, no <<<, no -C ~
    const { buildPinnedBundleSteps, buildUniversalInstallCommand } = await import('./installCommands.ts');
    const univDefault = buildUniversalInstallCommand(baseOpts);
    for (const c of [prodShort, shortCmd, legCmd, univDefault]) {
      assert.doesNotMatch(c, /<<</, 'install commands must avoid bash here-strings');
      assert.doesNotMatch(c, /gh auth/, 'default install commands must keep gh auth separate');
      assert.doesNotMatch(c, /env -u/, 'default install commands must not unset auth env vars');
      assert.doesNotMatch(c, /-C ~(\s|$)/, 'install commands must never extract directly into ~');
    }

    // Atomic fallback steps run cleanly one by one and fail closed on bad hash
    const stepHome = path.join(tmpRoot, 'step-home');
    fs.mkdirSync(stepHome, { recursive: true });
    tamper = false;
    const steps = buildPinnedBundleSteps(baseOpts, {
      bundleFile: 'full.tgz',
      sha256: shortHomeSha,
      layout: 'short-home',
      bundleBaseUrl: srv.baseUrl,
    });
    assert.ok(steps);
    assert.equal(steps.length, 4);
    for (const s of steps) {
      assert.equal(/[\r\n]/.test(s.command), false);
      assert.doesNotMatch(s.command, /<<</);
      assert.doesNotMatch(s.command, /gh auth/);
      assert.doesNotMatch(s.command, /env -u/);
      assert.doesNotMatch(s.command, /-C ~(\s|$)/);
    }
    const runStep = (cmd: string) =>
      new Promise<string>((resolve, reject) => {
        execFile(
          'bash',
          ['-c', cmd],
          { cwd: cwdDir, env: { ...process.env, HOME: stepHome }, encoding: 'utf8', timeout: 10000 },
          (err, stdout, stderr) => {
            if (err) reject(new Error(`${err.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
            else resolve(stdout);
          },
        );
      });
    for (const s of steps) {
      await runStep(s.command);
    }
    assert.equal(fs.existsSync(path.join(stepHome, '.local', 'agct', '.local', 'bin', 'pin-cli')), true);
    assert.equal(fs.existsSync(path.join(stepHome, '.cache', 'agct', 'full.tgz')), false);
  } finally {
    await srv.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});






