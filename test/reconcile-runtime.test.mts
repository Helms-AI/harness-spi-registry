import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { reconcileRuntime, type RuntimeRequest } from '../scripts/reconcile-runtime.mts';

const current = { source: 'harness-spi', version: '0.9.9', commit: 'a'.repeat(40) };
const commit = '5a1d621' + '0'.repeat(33);
const repository = 'https://github.com/Helms-AI/harness-spi';
const release = { name: 'harness-spi', version: '0.16.0', repository };
interface Fixture extends RuntimeRequest {
  readonly output: string;
  readonly lock: string;
  readonly calls: string[];
  marker: string;
  resolved: string;
  manifest: typeof release | null;
  onMain: boolean;
  writePin: boolean;
}

function fixture(t: test.TestContext): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'registry-sync-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lock = join(root, 'runtime.lock.json');
  writeFileSync(lock, JSON.stringify(current));
  const f: Fixture = {
    root, lock, output: join(root, 'output'), calls: [],
    marker: 'v0.16.0 5a1d621\n', resolved: commit, manifest: release, onMain: true, writePin: true,
    run(program, args) {
      f.calls.push([program, ...args].join(' '));
      if (program === 'gh') {
        if (args.includes('repos/Helms-AI/marketplace/contents/plugins/harness-spi/.vendored-from?ref=main')) return f.marker;
        if (args.includes('repos/Helms-AI/harness-spi/commits/' + f.marker.trim().split(' ')[1])) return f.resolved + '\n';
      }
      if (program === 'git') {
        if (args.includes('init')) return '';
        if (args.includes('fetch') && args.includes(repository + '.git') && args.includes('refs/heads/main')) return '';
        if (args.includes('merge-base')) {
          if (!f.onMain) throw new Error('Not on main');
          return '';
        }
        if (args.includes('show')) return JSON.stringify(f.manifest);
      }
      if (program === process.execPath && args[0] === join(root, 'scripts/pin-runtime.mts')) {
        if (args.includes('--check')) return '';
        if (args.includes('--source') && args.at(-2) === '--commit' && args.at(-1) === commit) {
          if (f.writePin) writeFileSync(lock, JSON.stringify({ ...current, commit, version: release.version }));
          return '';
        }
      }
      throw new Error('Unexpected command ' + f.calls.at(-1));
    },
  };
  return f;
}

test('resolves the published abbreviation, checks main and pins once across repeated dispatches', t => {
  const f = fixture(t);
  const expected = { version: release.version, commit };
  assert.deepEqual(reconcileRuntime(f), { updated: true, ...expected });
  assert.ok(f.calls.some(cmd => cmd.endsWith('merge-base --is-ancestor ' + commit + ' FETCH_HEAD')));
  for (const file of ['package.json', 'plugin.json', '.claude-plugin/plugin.json']) {
    assert.ok(f.calls.some(cmd => cmd.endsWith('show ' + commit + ':' + file)));
  }
  assert.equal(readFileSync(f.output, 'utf8'), 'updated=true\nversion=0.16.0\ncommit=' + commit + '\n');
  f.marker = 'v0.16.0 ' + commit;
  assert.deepEqual(reconcileRuntime(f), { updated: false, ...expected });
  assert.equal(f.calls.filter(cmd => cmd.includes('--source')).length, 1);
});

test('an older listing never replaces a newer pin or supplies its version to downstream steps', t => {
  const f = fixture(t);
  f.marker = 'v0.9.8 5a1d621';
  assert.deepEqual(reconcileRuntime(f), { updated: false, version: current.version, commit: current.commit });
  assert.equal(readFileSync(f.output, 'utf8'), 'updated=false\nversion=0.9.9\ncommit=' + current.commit + '\n');
  assert.ok(!f.calls.some(cmd => cmd.includes('fetch')));
});

test('real pin verification runs on an unchanged checkout and detects local drift', t => {
  const { root } = fixture(t);
  for (const file of ['runtime', 'runtime.lock.json', 'scripts/pin-runtime.mts']) {
    cpSync(file, join(root, file), { recursive: true });
  }
  // Only the external publication lookup is simulated.
  writeFileSync(join(root, 'gh'), `#!/bin/sh
case "$*" in
  *vendored-from*) echo "v0.0.0 5a1d621" ;;
  *commits/5a1d621*) echo "${commit}" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  const original = process.env.PATH;
  try {
    process.env.PATH = root + ':' + original;
    assert.equal(reconcileRuntime({ root }).updated, false);
    writeFileSync(join(root, 'runtime/LICENSE'), 'modified');
    assert.throws(() => reconcileRuntime({ root }), /Runtime differs/);
  } finally {
    process.env.PATH = original;
  }
});

test('rejects malformed or mutable provenance before pinning', t => {
  const f = fixture(t);
  for (const marker of ['v1.0.0 main', 'v0.16.0 5a1d62', 'v0.16.0 5a1d621\nfoo=bar',
    'v00.16.0 5a1d621', 'v1.0.0-beta 5a1d621', '1.0.0 5a1d621']) {
    f.marker = marker;
    assert.throws(() => reconcileRuntime(f), /provenance/);
  }
  f.marker = 'v0.9.9 5a1d621';
  assert.throws(() => reconcileRuntime(f), /retarget/);
  f.marker = 'v0.16.0 5a1d621';
  for (const bad of [current.commit, '5a1d621', commit + '\nextra=1']) {
    f.resolved = bad;
    assert.throws(() => reconcileRuntime(f), /commit/);
  }
  f.resolved = commit;
  f.onMain = false;
  assert.throws(() => reconcileRuntime(f), /Not on main/);
  assert.ok(!f.calls.some(cmd => cmd.includes('--source')));
  assert.ok(!existsSync(f.output));
});

test('fails closed on mismatched source metadata, unsuccessful pinning and invalid locks', t => {
  const f = fixture(t);
  for (const manifest of [null, { ...release, name: 'other' }, { ...release, version: '0.17.0' },
    { ...release, repository: repository + '-fork' }]) {
    f.manifest = manifest;
    assert.throws(() => reconcileRuntime(f), /manifest/);
  }
  assert.ok(!f.calls.some(cmd => cmd.includes('--source')));
  f.manifest = release;
  f.writePin = false;
  assert.throws(() => reconcileRuntime(f), /pin/);
  for (const pin of [null, { ...current, source: 'other' }, { ...current, commit: 'HEAD' }, { ...current, version: 'x' }]) {
    writeFileSync(f.lock, JSON.stringify(pin));
    assert.throws(() => reconcileRuntime(f), /lock/);
  }
  assert.ok(!existsSync(f.output));
});
