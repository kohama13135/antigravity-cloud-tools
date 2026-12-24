import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

