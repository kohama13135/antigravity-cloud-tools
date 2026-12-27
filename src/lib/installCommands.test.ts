import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  AI_STUDIO_ANDROID_TOOLS,
  AI_STUDIO_COMMON_TOOLS,
  AI_STUDIO_WEB_TOOLS,
  buildAiStudioAllInOneCommand,
  buildAiStudioCheckCommand,
  buildAiStudioDiffCommand,
  buildAiStudioScriptCommand,
  buildAiStudioSteps,
  getAiStudioDesiredTools,
} from './installCommands';

const INSTALL_SH = path.resolve(process.cwd(), 'install.sh');
const SETUP_SH = path.resolve(process.cwd(), 'scripts/ai-studio-setup.sh');

function parseTierToolSpecs(): Set<string> {
  const src = fs.readFileSync(INSTALL_SH, 'utf8');
  const match = src.match(/TIER_TOOL_SPECS=\(([\s\S]*?)\)/);
  assert(match, 'TIER_TOOL_SPECS array not found in install.sh');
  const tools = new Set<string>();
  for (const m of match[1].matchAll(/"[a-z-]+:([^"]+)"/g)) {
    tools.add(m[1]);
  }
  return tools;
}

test('AI Studio desired tool lists are unique and exist in install.sh TIER_TOOL_SPECS', () => {
  const available = parseTierToolSpecs();
  const both = getAiStudioDesiredTools('both');
  const web = getAiStudioDesiredTools('web');
  const android = getAiStudioDesiredTools('android');

  assert.equal(new Set(both).size, both.length, 'both list contains duplicates');
  assert.equal(new Set(web).size, web.length, 'web list contains duplicates');
  assert.equal(new Set(android).size, android.length, 'android list contains duplicates');

  for (const tool of both) {
    assert.equal(available.has(tool), true, `tool "${tool}" missing from install.sh TIER_TOOL_SPECS`);
  }

  // Web profile excludes Android-only tools; Android profile excludes Web-only tools
  for (const aTool of AI_STUDIO_ANDROID_TOOLS) {
    assert.equal(web.includes(aTool), false, `web profile should not include ${aTool}`);
    assert.equal(android.includes(aTool), true, `android profile should include ${aTool}`);
  }
  for (const wTool of AI_STUDIO_WEB_TOOLS) {
    assert.equal(android.includes(wTool), false, `android profile should not include ${wTool}`);
    assert.equal(web.includes(wTool), true, `web profile should include ${wTool}`);
  }
  // Legacy Android tools stay excluded from modern Android 16+ list
  assert.equal(android.includes('apktool'), false);
  assert.equal(android.includes('uber-apk-signer'), false);
  assert.equal(android.includes('fastboot'), false);
  // --no-npm strips npm CLIs
  const webNoNpm = getAiStudioDesiredTools('web', { noNpm: true });
  assert.equal(webNoNpm.includes('tsc'), false);
  assert.equal(webNoNpm.includes('tsx'), false);
  assert.equal(webNoNpm.includes('eslint'), false);
  assert.equal(webNoNpm.includes('taze'), false);
  assert.equal(webNoNpm.includes('serwist'), false);
  assert.equal(webNoNpm.includes('biome'), true);
  assert.ok(AI_STUDIO_COMMON_TOOLS.length >= 30);
});

test('scripts/ai-studio-setup.sh passes bash -n and --check detects host runtime cleanly', () => {
  execFileSync('bash', ['-n', SETUP_SH], { stdio: 'pipe' });

  const out = execFileSync('bash', [SETUP_SH, '--profile', 'web', '--check'], {
    encoding: 'utf8',
  });
  assert.match(out, /DETECTED_CONTAINER=web/);
  assert.match(out, /PROFILE=web/);
  assert.match(out, /HOST_TOOLS=.*node/);
  assert.match(out, /INSTALL_CMD=bash ".*install\.sh" --only .+ --no-gh-login/);
});

test('buildAiStudioCheckCommand and buildAiStudioDiffCommand pass bash -n and skip existing tools', () => {
  for (const profile of ['both', 'web', 'android'] as const) {
    const checkCmd = buildAiStudioCheckCommand(profile);
    execFileSync('bash', ['-n', '-c', checkCmd], { stdio: 'pipe' });

    const remoteDiff = buildAiStudioDiffCommand({
      profile,
      withSkill: true,
      noRc: true,
      noNpm: profile === 'web',
      jobs: '8',
      ref: 'v0.2.0',
    });
    execFileSync('bash', ['-n', '-c', remoteDiff], { stdio: 'pipe' });
    assert.match(remoteDiff, /--no-gh-login/);
    assert.match(remoteDiff, /--with-skill/);
    assert.match(remoteDiff, /--no-rc/);
    assert.match(remoteDiff, /--jobs 8/);
    assert.match(remoteDiff, /--ref v0\.2\.0/);
  }

  // Simulate a directory containing all desired android tools EXCEPT 'ktlint' and 'hexyl'
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-studio-diff-'));
  const binDir = path.join(tmpDir, '.local', 'bin');
  const logFile = path.join(tmpDir, 'called.log');
  fs.mkdirSync(binDir, { recursive: true });
  try {
    const desired = getAiStudioDesiredTools('android');
    for (const tool of desired) {
      if (tool === 'ktlint' || tool === 'hexyl') continue;
      fs.writeFileSync(path.join(binDir, tool), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    }
    // Stub install.sh so we verify exact --only argument without hitting the network
    fs.writeFileSync(
      path.join(tmpDir, 'install.sh'),
      `#!/usr/bin/env bash\necho "$*" > "${logFile}"\n`,
      { mode: 0o755 },
    );

    const localDiff = buildAiStudioDiffCommand({
      profile: 'android',
      useLocalScript: true,
      noRc: true,
    });
    const stdout = execFileSync('bash', ['-c', localDiff], {
      cwd: tmpDir,
      encoding: 'utf8',
      env: { HOME: tmpDir, PATH: `${binDir}:/usr/bin:/bin` },
    });
    assert.match(stdout, /Installing missing: ktlint,hexyl/);
    const calledArgs = fs.readFileSync(logFile, 'utf8').trim();
    assert.equal(calledArgs, '--only ktlint,hexyl --no-gh-login --no-rc');

    // Now add the last two tools -> diff command skips installer completely
    fs.rmSync(logFile, { force: true });
    for (const tool of ['ktlint', 'hexyl']) {
      fs.writeFileSync(path.join(binDir, tool), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    }
    const skipOut = execFileSync('bash', ['-c', localDiff], {
      cwd: tmpDir,
      encoding: 'utf8',
      env: { HOME: tmpDir, PATH: `${binDir}:/usr/bin:/bin` },
    });
    assert.match(skipOut, /All desired tools already installed\./);
    assert.equal(fs.existsSync(logFile), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildAiStudioScriptCommand and buildAiStudioSteps respect options and sanitize ref', () => {
  const scriptCmd = buildAiStudioScriptCommand({
    profile: 'web',
    withSkill: true,
    noRc: true,
    noNpm: true,
    jobs: '4',
    ref: 'bad ref;rm -rf /',
  });
  assert.equal(scriptCmd, 'bash scripts/ai-studio-setup.sh --profile web --with-skill --no-rc --no-npm --jobs 4');

  const steps = buildAiStudioSteps({ profile: 'both', useLocalScript: false });
  assert.equal(steps.length, 4);
  assert.equal(steps[0].id, 'preflight');
  assert.equal(steps[1].id, 'install');
  assert.equal(steps[2].id, 'path');
  assert.equal(steps[3].id, 'gh-auth');
  assert.match(steps[1].command, /install\.sh \| bash -s -- --only "\$M" --no-gh-login/);
});

test('buildAiStudioAllInOneCommand generates valid single-paste commands for local and remote modes', () => {
  const localCmd = buildAiStudioAllInOneCommand({
    profile: 'both',
    useLocalScript: true,
    withSkill: true,
    jobs: '8',
  });
  execFileSync('bash', ['-n', '-c', localCmd], { stdio: 'pipe' });
  assert.match(localCmd, /^bash scripts\/ai-studio-setup\.sh --profile both --with-skill --jobs 8 && export PATH="\$HOME\/\.local\/bin:\$PATH" && \(bash \.\/install\.sh --check \| head -n 30\)$/);
  assert.doesNotMatch(localCmd, /gh auth login/);

  const localWithGh = buildAiStudioAllInOneCommand({
    profile: 'web',
    useLocalScript: true,
    includeGhAuth: true,
  });
  execFileSync('bash', ['-n', '-c', localWithGh], { stdio: 'pipe' });
  assert.match(localWithGh, /gh auth login/);

  const remoteCmd = buildAiStudioAllInOneCommand({
    profile: 'android',
    useLocalScript: false,
    noNpm: true,
    noRc: true,
    ref: 'bad ref;rm -rf /',
  });
  execFileSync('bash', ['-n', '-c', remoteCmd], { stdio: 'pipe' });
  assert.match(remoteCmd, /CONTAINER=\$R PROFILE=android/);
  assert.match(remoteCmd, /--only "\$M" --no-gh-login --no-rc --no-npm/);
  assert.match(remoteCmd, /--check \| head -n 30/);
  assert.doesNotMatch(remoteCmd, /rm -rf/);
});

test('buildAiStudioQuickCommand, chat prompt, System Instructions, and ai-studio pinned fallback produce valid, PATH-persistent commands', async () => {
  const {
    buildAiStudioChatPrompt,
    buildAiStudioQuickCommand,
    buildAiStudioSystemInstructions,
    buildPinnedBundleCommand,
  } = await import('./installCommands');

  const quick = buildAiStudioQuickCommand();
  execFileSync('bash', ['-n', '-c', quick], { stdio: 'pipe' });
  assert.equal(/[\r\n]/.test(quick), false);
  assert.match(quick, /install\.sh \| bash -s -- --ai-studio --no-gh-login$/);
  assert.doesNotMatch(quick, /slim\.tgz/);
  assert.doesNotMatch(quick, /export PATH=/);

  const coreQuick = buildAiStudioQuickCommand({ tier: 'core', withSkill: true, ref: 'v0.3.0' });
  execFileSync('bash', ['-n', '-c', coreQuick], { stdio: 'pipe' });
  assert.match(coreQuick, /\/v0\.3\.0\/install\.sh \| bash -s -- --core --fast --no-gh-login --with-skill --ref v0\.3\.0$/);

  const chatPrompt = buildAiStudioChatPrompt(quick);
  assert.match(chatPrompt, /Run this once to install token-efficient CLI tools/);
  assert.ok(chatPrompt.includes(quick));

  const sysInst = buildAiStudioSystemInstructions({ tier: 'ai-studio' });
  assert.ok(sysInst.includes(quick));
  assert.match(sysInst, /\/usr\/local\/bin/);

  const pinnedAiStudio = buildPinnedBundleCommand(
    {
      platform: 'linux',
      mode: 'ai-studio',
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
      downloadTarget: 'cache',
    },
    {
      bundleFile: 'slim.tgz',
      sha256: 'f'.repeat(64),
      layout: 'short-home',
    },
  );
  assert.ok(pinnedAiStudio);
  execFileSync('bash', ['-n', '-c', pinnedAiStudio], { stdio: 'pipe' });
  assert.match(pinnedAiStudio, / && /);
  assert.match(pinnedAiStudio, /\/usr\/local\/bin/);
});

