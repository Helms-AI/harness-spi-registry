import assert from 'node:assert/strict';
import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const command = resolve(import.meta.dirname, '../scripts/prepare-dependency-release.mts');
const oldPin = { source: 'harness-spi', version: '0.16.1', commit: 'a'.repeat(40) };
const newPin = { ...oldPin, version: '0.17.0', commit: 'b'.repeat(40) };
const guide = 'docs/getting-started/overview.md';
const install = 'docs/getting-started/installation.md';

interface Fixture {
  readonly root: string;
  readonly write: (path: string, content: string | object) => void;
  readonly read: (path: string) => string;
  readonly updatePackage: (version: string, lock?: boolean) => void;
  readonly run: (options?: NodeJS.ProcessEnv) => SpawnSyncReturns<string>;
}

// Offline Forge adapter. Reject a missing replay digest and record the notes sent to Forge.
const forge = `
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const paths = ['.claude-plugin/plugin.json', '.antigravity-plugin/plugin.json', '.codex-plugin/plugin.json',
  'package.json', 'site/package.json', 'package-lock.json', 'site/package-lock.json', 'site/plugin.site.json',
  '.forge/baseline.json', '.forge/manifest.json', 'CHANGELOG.md', 'docs/log.md'];
const [, , intent, ...args] = process.argv;
assert.equal(intent, 'prepare-release');
const planDigest = '4'.repeat(64);
if (args.includes('--dry-run')) {
  if (process.env.BAD_PLAN) paths[0] = 'runtime/package.json';
  const changes = paths.map(path => ({ action: 'update', path }));
  console.log(JSON.stringify({ ok: true, intent, planDigest, changes, conflicts: [] }));
} else {
  assert.ok(args.includes('--apply'));
  assert.equal(args[args.indexOf('--plan-digest') + 1], planDigest);
  const version = args[args.indexOf('--version') + 1];
  const summary = args[args.indexOf('--note') + 1];
  for (const path of ['package.json', 'site/package.json', 'site/plugin.site.json']) {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (path === 'site/plugin.site.json') data.releases = [{version, summary}];
    writeFileSync(path, JSON.stringify({ ...data, version }));
  }
  console.log(JSON.stringify({ ok: true, planDigest, changedFiles: paths }));
}
`;

function fixture(t: test.TestContext): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'registry-dependency-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const read = (path: string): string => readFileSync(join(root, path), 'utf8');
  function write(path: string, content: string | object): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  const pkg = { name: 'harness-spi-registry', version: '0.2.9' };
  function updatePackage(version: string, lock = true): void {
    const site = { ...pkg, name: pkg.name + '-site', dependencies: { '@helms-ai/tokens': '^' + version } };
    write('site/package.json', site);
    if (lock) write('site/package-lock.json', { ...pkg, packages: {
      '': site, 'node_modules/@helms-ai/tokens': { version },
    } });
  }
  write('package.json', pkg);
  write('package-lock.json', { ...pkg, packages: { '': pkg } });
  write('site/plugin.site.json', { ...pkg, releases: [] });
  updatePackage('0.15.2');
  write('runtime.lock.json', oldPin);
  write('.mcp.json', { mcpServers: { [pkg.name]: { args: ['-e', 'launcher', 'root', pkg.version] } } });
  write('operations.spec.json', { service: pkg });
  write('lib/tools.mts', "const lookup = ok ? get() : '0.2.9';\n    return '0.2.9';\n");
  const header = '---\ngenerated:\n  at: "2021-01-01T00:00:00Z"\nstale_after: "2021-06-01T00:00:00Z"\n---\n';
  write(install, header + 'Includes a checksum-pinned Harness SPI 0.16.1 runtime.');
  write(guide, header + '[Harness SPI 0.16.1](https://github.com/Helms-AI/harness-spi/tree/' + oldPin.commit + ')');
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_OUTPUT: join(root, 'result'), PLUGIN_FORGE_CLI: join(root, 'forge.mjs') };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: root, env });
  };
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture');
  write('forge.mjs', forge);
  return { root, read, write, updatePackage, run: options => spawnSync(process.execPath, [command], {
    cwd: root, encoding: 'utf8', env: { ...env, ...options },
  }) };
}

test('unchanged dependencies do not call Forge or advance the patch', t => {
  const { run, read } = fixture(t);
  const result = run({ PLUGIN_FORGE_CLI: '' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(read('result'), /^updated=false$/m);
  assert.match(read('result'), /^version=0\.2\.9$/m);
});

test('npm changes alone publish one patch and preserve the current SPI guides', t => {
  const { run, read, updatePackage } = fixture(t);
  const before = read(guide);
  updatePackage('0.15.3');
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(read('result'), /^updated=true$/m);
  assert.match(read('result'), /^version=0\.2\.10$/m);
  assert.match(read('site/plugin.site.json'), /@helms-ai\/tokens 0\.15\.3/);
  assert.equal(read(guide), before);
});

test('runtime-only patch preserves inline JSON formatting and records deterministic UTC dates', t => {
  const { run, read, write } = fixture(t);
  const launcher = read('.mcp.json');
  const spec = read('operations.spec.json');
  write('runtime.lock.json', newPin);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read('.mcp.json'), launcher.replace('0.2.9', '0.2.10'));
  assert.equal(read('operations.spec.json'), spec.replace('0.2.9', '0.2.10'));
  assert.match(read(guide), /at: "[0-9-]+T00:00:00Z"/);
  assert.match(read(install), /stale_after: "[0-9-]+T00:00:00Z"/);
  assert.match(read('result'), /^summary=.*Harness SPI 0\.17\.0/m);
});

test('combined changes advance once, bind the SDK link to the commit and update every launcher', t => {
  const { run, read, write, updatePackage } = fixture(t);
  updatePackage('0.16.0');
  write('runtime.lock.json', newPin);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  for (const file of ['package.json', 'site/package.json', '.mcp.json', 'operations.spec.json', 'lib/tools.mts']) {
    assert.match(read(file), /0\.2\.10/, file);
    assert.doesNotMatch(read(file), /0\.2\.9/, file);
  }
  assert.ok(read(guide).includes('/tree/' + newPin.commit));
  for (const file of [guide, install, 'site/plugin.site.json']) {
    assert.match(read(file), /Harness SPI 0\.17\.0/);
    assert.doesNotMatch(read(file), /2021-/);
  }
  assert.match(read('result'), /^summary=.*@helms-ai\/tokens 0\.16\.0/m);
  const after = read('site/plugin.site.json');
  const repeat = run({ PLUGIN_FORGE_CLI: '' });
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.equal(read('site/plugin.site.json'), after);
});

test('rejects changed or stale plans and malformed metadata before starting the release', t => {
  const { run, read, write, updatePackage } = fixture(t);
  const before = read('package.json');
  function rejects(pattern: RegExp, env?: NodeJS.ProcessEnv): void {
    const result = run(env);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, pattern);
    assert.equal(read('package.json'), before);
  }
  updatePackage('0.15.3', false);
  rejects(/lockfile/i);
  updatePackage('0.14.0');
  rejects(/downgrade/i);
  updatePackage('0.15.3');
  rejects(/PLUGIN_FORGE_CLI/, { PLUGIN_FORGE_CLI: '' });
  rejects(/plan/i, { BAD_PLAN: '1' });
  write('runtime.lock.json', { ...newPin, version: oldPin.version });
  rejects(/runtime/i);
  write('runtime.lock.json', { ...newPin, commit: 'bad' });
  rejects(/runtime/i);
  write('runtime.lock.json', newPin);
  write(guide, 'stale guide');
  rejects(/overview.md/);
});

test('rejects linked metadata rather than writing through it', t => {
  const { root, run, read, updatePackage } = fixture(t);
  updatePackage('0.15.3');
  rmSync(join(root, 'lib/tools.mts'));
  symlinkSync(join(root, 'package.json'), join(root, 'lib/tools.mts'));
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /tools.mts/);
  assert.match(read('package.json'), /0\.2\.9/);
});
