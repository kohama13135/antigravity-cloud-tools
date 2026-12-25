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

    // Idempotent fast-skip: zero new HTTP requests
    const reqCountBefore = srv.logs.length;
    const res2 = await runInstall(['--minimal', '--with-skill'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
      SKILL_DIR: skillDir,
      GITHUB_BASE: srv.baseUrl,
      GITHUB_API_BASE: srv.baseUrl,
    });
    assert.equal(res2.exitCode, 0);
    assert.match(res2.stdout, /already installed/);
    assert.equal(srv.logs.length, reqCountBefore);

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

test('x86_64 Android dev tools: xq, jq, just, adb/fastboot platform-tools, ktlint, bundletool, apktool, jadx, uber-apk-signer', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-anddev-x86-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const xqTar = makeTarGz({
    xq: { content: makeFakeExecutable('xq', '1.5.1'), mode: 0o755 },
  });
  const justTar = makeTarGz({
    just: { content: makeFakeExecutable('just', '1.40.0'), mode: 0o755 },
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
          `linux-x86_64\tjust\t${srv.baseUrl}/assets/just.tar.gz`,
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
    '/assets/just.tar.gz': (_req, res) => {
      res.writeHead(200);
      res.end(justTar);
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
      ['--only', 'jq,xq,just,adb,ktlint,bundletool,apktool,jadx,uber-apk-signer'],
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
      execFileSync(path.join(binDir, 'just'), ['--version'], { encoding: 'utf8' }).trim(),
      'just 1.40.0',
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
      ripgrep|fd|tokei|eza|uv|sd|yq|jq|just|difftastic|ast-grep|ruff|hyperfine|bat|git-delta|android-tools|aapt2|apksigner|sqlite)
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
    for (const expectedPkg of ['android-tools', 'aapt2', 'apksigner', 'sqlite', 'jq', 'just', 'hyperfine', 'bat', 'git-delta']) {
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

test('x86_64 ultra-lightweight CLIs: single-file .gz (taplo), zip (fend), tar.gz (hexyl, pastel, grex, tspin, qrtool, rip), standalone (shfmt, oha)', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-ultralight-x86-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const taploGz = zlib.gzipSync(Buffer.from(makeFakeExecutable('taplo', '0.9.3'), 'utf8'));
  const hexylTar = makeTarGz({ 'hexyl-0.16/hexyl': { content: makeFakeExecutable('hexyl', '0.16.0'), mode: 0o755 } });
  const pastelTar = makeTarGz({ 'pastel-0.10/pastel': { content: makeFakeExecutable('pastel', '0.10.0'), mode: 0o755 } });
  const grexTar = makeTarGz({ grex: { content: makeFakeExecutable('grex', '1.4.5'), mode: 0o755 } });
  const tspinTar = makeTarGz({ tspin: { content: makeFakeExecutable('tspin', '4.0.0'), mode: 0o755 } });
  const qrtoolTar = makeTarGz({ 'qrtool-0.13/qrtool': { content: makeFakeExecutable('qrtool', '0.13.2'), mode: 0o755 } });
  const ripTar = makeTarGz({ rip: { content: makeFakeExecutable('rip', '0.9.4'), mode: 0o755 } });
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
          `linux-x86_64\ttaplo\t${srv.baseUrl}/assets/taplo-linux-x86_64.gz`,
          `linux-x86_64\thexyl\t${srv.baseUrl}/assets/hexyl.tar.gz`,
          `linux-x86_64\tpastel\t${srv.baseUrl}/assets/pastel.tar.gz`,
          `linux-x86_64\tgrex\t${srv.baseUrl}/assets/grex.tar.gz`,
          `linux-x86_64\ttspin\t${srv.baseUrl}/assets/tailspin.tar.gz`,
          `linux-x86_64\tqrtool\t${srv.baseUrl}/assets/qrtool.tar.gz`,
          `linux-x86_64\trip\t${srv.baseUrl}/assets/rip2.tar.gz`,
          `linux-x86_64\tfend\t${srv.baseUrl}/assets/fend.zip`,
          `linux-x86_64\tshfmt\t${srv.baseUrl}/assets/shfmt_v3.10_linux_amd64`,
          `linux-x86_64\toha\t${srv.baseUrl}/assets/oha-linux-amd64`,
        ].join('\n') + '\n',
      );
    },
    '/assets/taplo-linux-x86_64.gz': (_req, res) => { res.writeHead(200); res.end(taploGz); },
    '/assets/hexyl.tar.gz': (_req, res) => { res.writeHead(200); res.end(hexylTar); },
    '/assets/pastel.tar.gz': (_req, res) => { res.writeHead(200); res.end(pastelTar); },
    '/assets/grex.tar.gz': (_req, res) => { res.writeHead(200); res.end(grexTar); },
    '/assets/tailspin.tar.gz': (_req, res) => { res.writeHead(200); res.end(tspinTar); },
    '/assets/qrtool.tar.gz': (_req, res) => { res.writeHead(200); res.end(qrtoolTar); },
    '/assets/rip2.tar.gz': (_req, res) => { res.writeHead(200); res.end(ripTar); },
    '/assets/fend.zip': (_req, res) => { res.writeHead(200); res.end(fendZip); },
    '/assets/shfmt_v3.10_linux_amd64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('shfmt', '3.10.0')); },
    '/assets/oha-linux-amd64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('oha', '1.8.0')); },
  });

  try {
    const res = await runInstall(
      ['--only', 'taplo,hexyl,pastel,grex,tspin,qrtool,rip,fend,shfmt,oha'],
      {
        HOME: tmpHome,
        BIN_DIR: binDir,
        LIB_DIR: libDir,
        GITHUB_BASE: srv.baseUrl,
        GITHUB_API_BASE: srv.baseUrl,
      },
    );
    assert.equal(res.exitCode, 0, res.stderr);

    assert.equal(execFileSync(path.join(binDir, 'taplo'), ['--version'], { encoding: 'utf8' }).trim(), 'taplo 0.9.3');
    assert.equal(execFileSync(path.join(binDir, 'hexyl'), ['--version'], { encoding: 'utf8' }).trim(), 'hexyl 0.16.0');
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
    assert.match(checkRes.stdout, /OK\thexyl\s+/);
    assert.match(checkRes.stdout, /OK\ttspin\s+/);
    assert.match(checkRes.stdout, /OK\trip\s+/);
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('x86_64 CI quality gate CLIs: biome, actionlint, zizmor, osv-scanner, typos, scc, resvg, oxipng', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-ci-x86-'));
  const binDir = path.join(tmpHome, '.local', 'bin');
  const libDir = path.join(tmpHome, '.local', 'lib', 'ai-kit');

  const actionlintTar = makeTarGz({ actionlint: { content: makeFakeExecutable('actionlint', '1.7.12'), mode: 0o755 } });
  const zizmorTar = makeTarGz({ zizmor: { content: makeFakeExecutable('zizmor', '1.33.1'), mode: 0o755 } });
  const typosTar = makeTarGz({ typos: { content: makeFakeExecutable('typos', '1.53.0'), mode: 0o755 } });
  const sccTar = makeTarGz({ scc: { content: makeFakeExecutable('scc', '4.1.0'), mode: 0o755 } });
  const resvgTar = makeTarGz({ resvg: { content: makeFakeExecutable('resvg', '0.51.0'), mode: 0o755 } });
  const oxipngTar = makeTarGz({ oxipng: { content: makeFakeExecutable('oxipng', '10.2.1'), mode: 0o755 } });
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
    '/assets/actionlint.tar.gz': (_req, res) => { res.writeHead(200); res.end(actionlintTar); },
    '/assets/zizmor.tar.gz': (_req, res) => { res.writeHead(200); res.end(zizmorTar); },
    '/assets/osv-scanner_linux_amd64': (_req, res) => { res.writeHead(200); res.end(makeFakeExecutable('osv-scanner', '2.8.1')); },
    '/assets/typos.tar.gz': (_req, res) => { res.writeHead(200); res.end(typosTar); },
    '/assets/scc.tar.gz': (_req, res) => { res.writeHead(200); res.end(sccTar); },
    '/assets/resvg.tar.gz': (_req, res) => { res.writeHead(200); res.end(resvgTar); },
    '/assets/oxipng.tar.gz': (_req, res) => { res.writeHead(200); res.end(oxipngTar); },
  });

  try {
    const res = await runInstall(
      ['--only', 'biome,actionlint,zizmor,osv-scanner,typos,scc,resvg,oxipng'],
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
      ['actionlint', '1.7.12'],
      ['zizmor', '1.33.1'],
      ['osv-scanner', '2.8.1'],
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
    for (const cmd of ['biome', 'actionlint', 'zizmor', 'osv-scanner', 'typos', 'scc', 'resvg', 'oxipng']) {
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
if [ "$1" = "install" ] && [ "$2" = "-g" ]; then
  shift 2
  for p in "$@"; do
    cmd="$p"
    [ "$p" = "typescript" ] && cmd="tsc"
    printf '#!/usr/bin/env bash\\necho "%s mock-1.0.0"\\n' "$cmd" > "${binDir}/$cmd"
    chmod +x "${binDir}/$cmd"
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
    assert.equal(npmCalls[0], 'install -g typescript tsx eslint');

    const checkRes = await runInstall(['--check'], {
      HOME: tmpHome,
      BIN_DIR: binDir,
      LIB_DIR: libDir,
    });
    assert.equal(checkRes.exitCode, 0);
    for (const cmd of ['tsc', 'tsx', 'eslint']) {
      assert.match(checkRes.stdout, new RegExp(`OK\\t${cmd}\\s+`));
    }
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
  assert.match(steps[3].command, /^gh auth login --hostname github\.com --git-protocol https --scopes repo --web && gh auth setup-git$/);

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
  assert.match(oneliner, /\/v0\.2\.0\/install\.sh \| bash -s -- --full --ref v0\.2\.0$/);
});




