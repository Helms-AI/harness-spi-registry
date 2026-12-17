import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const script = join(import.meta.dirname, '../scripts/publish-dependency-pr.mts');
const branch = 'chore/registry-dependencies';
const paths = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.antigravity-plugin/plugin.json',
  'package.json', 'package-lock.json', 'site/package.json', 'site/package-lock.json', 'site/plugin.site.json',
  '.forge/manifest.json', '.forge/baseline.json', 'CHANGELOG.md', 'docs/log.md', '.mcp.json', 'operations.spec.json',
  'lib/tools.mts', 'runtime/LICENSE', 'runtime.lock.json', 'docs/getting-started/overview.md', 'docs/getting-started/installation.md'];

test('reuses one dependency PR, preserves an identical head, and refuses stale bases', t => {
  const root = mkdtempSync(join(tmpdir(), 'registry-publish-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'source');
  const remote = join(root, 'origin');
  const output = join(root, 'out');
  const git = (...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  mkdirSync(cwd);
  git('init', '-q', '-b', 'main');
  git('init', '-q', '--bare', '-b', 'main', remote);
  git('remote', 'add', 'origin', remote);
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.com');
  for (const file of paths) {
    mkdirSync(join(cwd, file, '..'), {recursive: true});
    writeFileSync(join(cwd, file), '{}\n');
  }
  git('add', '.');
  git('commit', '-qm', 'initial');
  git('push', '-q', 'origin', 'main');
  const base = git('rev-parse', 'HEAD');
  const head = (): string => git('rev-parse', 'origin/' + branch);
  writeFileSync(join(root, 'gh'), `#!/bin/sh
set -eu
case "$*" in
  "pr list "*) if test -f ../created; then echo 42; fi ;;
  "pr create "*) test ! -f ../created; touch ../created; echo https://github.com/Helms-AI/harness-spi-registry/pull/42 ;;
  "api repos/Helms-AI/harness-spi-registry/pulls/42 "*) touch ../updated ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  const publish = (sha = base): string => execFileSync(process.execPath, [script], { cwd, encoding: 'utf8', stdio: 'pipe',
    env: { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE, PATH: root + ':' + process.env.PATH, HOME: root, EXPECTED_BASE: sha, SUMMARY: 'Use Harness SPI 0.16.1.',
      VERSION: '0.2.2', GITHUB_OUTPUT: output } });
  writeFileSync(join(cwd, 'site/package-lock.json'), '{"version":"0.2.2"}\n');
  writeFileSync(join(cwd, 'unrelated.txt'), 'untracked');
  assert.throws(() => publish('a'.repeat(40)), /main/);
  publish();
  const initial = head();
  assert.equal(git('diff', '--name-only', base, initial), 'site/package-lock.json');
  assert.equal(readFileSync(output, 'utf8'), 'number=42\nhead=' + initial + '\n');
  git('reset', '-q', base);
  publish();
  assert.equal(head(), initial);
  git('reset', '-q', base);
  writeFileSync(join(cwd, 'runtime.lock.json'), '{"version":"0.16.1"}\n');
  publish();
  assert.notEqual(head(), initial);
  assert.equal(git('rev-parse', head() + '^'), base);
  assert.equal(readFileSync(join(root, 'updated'), 'utf8'), '');
  assert.equal(git('rev-parse', 'origin/main'), base);
});

test('dependency workflow uses verified publication data, pinned Forge and PR-only delivery', () => {
  const workflow = readFileSync('.github/workflows/sync-ryanhelms-deps.yml', 'utf8');
  for (const item of ['harness-spi-published', 'ryanhelms-package-published', 'schedule:', 'workflow_dispatch:',
    'node scripts/reconcile-runtime.mts', 'node scripts/prepare-dependency-release.mts',
    'node scripts/publish-dependency-pr.mts', 'node scripts/merge-dependency-pr.mts',
    'npm install --package-lock-only --ignore-scripts', '5e2386306f3ebb3aa7769f4b42803f0b9eb6d650',
    'secrets.HELMS_SITE_APP_PRIVATE_KEY', "github.ref == 'refs/heads/main'"]) assert.ok(workflow.includes(item), item);
  assert.doesNotMatch(workflow, /client_payload|HEAD:main|continue-on-error|--admin|MARKETPLACE_APP_PRIVATE_KEY/);
});
