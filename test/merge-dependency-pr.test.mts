import assert from 'node:assert/strict';
import childProcess, { type ExecFileSyncOptions } from 'node:child_process';
import test from 'node:test';
import timers from 'node:timers/promises';
import { mergeDependencyPr } from '../scripts/merge-dependency-pr.mts';

const repo = 'Helms-AI/harness-spi-registry';
const env = {
  GH_TOKEN: 'reader', GH_MERGE_TOKEN: 'publisher', PR_NUMBER: '42',
  EXPECTED_BASE: 'a'.repeat(40), EXPECTED_HEAD: 'b'.repeat(40),
};
const check = (workflowName: string, name: string, conclusion = 'SUCCESS') =>
  ({ __typename: 'CheckRun', workflowName, name, conclusion, status: 'COMPLETED' });
const checks = [
  check('ci', 'plugin'), check('Plugin Forge check', 'check'), check('deploy-site', 'build'),
  check('deploy-site', 'deploy', 'SKIPPED'),
];
const ready = {
  number: 42, state: 'OPEN', isDraft: false, isCrossRepository: false, headRepository: { nameWithOwner: repo },
  baseRefName: 'main', baseRefOid: env.EXPECTED_BASE, headRefName: 'chore/registry-dependencies',
  headRefOid: env.EXPECTED_HEAD, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  reviewDecision: '', latestReviews: [], reviewRequests: [], statusCheckRollup: checks,
};
const merged = { ...ready, state: 'MERGED' };

interface Fixture {
  snapshots: readonly unknown[];
  main: string;
  waits: number;
  merges: number;
  reads: number;
}

function fixture(t: test.TestContext): Fixture {
  const f: Fixture = { snapshots: [ready, merged], main: env.EXPECTED_BASE, waits: 0, merges: 0, reads: 0 };
  t.mock.method(timers, 'setTimeout', async (ms: number): Promise<void> => {
    assert.equal(ms, 20_000);
    f.waits++;
  });
  t.mock.method(childProcess, 'execFileSync', (file: string, args: string[], options: ExecFileSyncOptions): string => {
    assert.equal(file, 'gh');
    assert.equal(options.env?.GH_MERGE_TOKEN, undefined);
    assert.equal(options.env?.GH_TOKEN, args[1] === 'merge' ? 'publisher' : 'reader');
    if (args[0] === 'api') {
      assert.ok(args.includes('repos/' + repo + '/git/ref/heads/main'));
      return f.main + '\n';
    }
    assert.deepEqual(args.slice(0, 5), ['pr', args[1], '42', '--repo', 'github.com/' + repo]);
    if (args[1] === 'view') {
      assert.equal(args[5], '--json');
      assert.deepEqual(args[6]?.split(',').sort(), Object.keys(ready).sort());
      return JSON.stringify(f.snapshots[Math.min(f.reads++, f.snapshots.length - 1)]);
    }
    assert.deepEqual(args, ['pr', 'merge', '42', '--repo', 'github.com/' + repo, '--squash', '--match-head-commit', env.EXPECTED_HEAD]);
    f.merges++;
    return '';
  });
  return f;
}

test('uses separate tokens and squashes only the checked head once', async t => {
  const f = fixture(t);
  assert.equal(await mergeDependencyPr(env), 'merged');
  assert.equal(await mergeDependencyPr(env), 'already merged');
  assert.equal(f.merges, 1);
  assert.equal(f.waits, 0);
});

test('rejects invalid inputs before reading any PR', async t => {
  const f = fixture(t);
  for (const change of [{ PR_NUMBER: '-1' }, { PR_NUMBER: '0' }, { EXPECTED_BASE: 'main' }, { EXPECTED_HEAD: 'abcd' },
    { GH_TOKEN: '' }, { GH_MERGE_TOKEN: '' }]) {
    await assert.rejects(mergeDependencyPr({ ...env, ...change }), /Invalid/);
  }
  await assert.rejects(mergeDependencyPr({}), /Invalid/);
  assert.equal(f.reads, 0);
  assert.equal(f.merges, 0);
});

test('refuses changed PR identity, forks, drafts, closed PRs, conflicts, and stale bases', async t => {
  const f = fixture(t);
  for (const change of [{ number: 7 }, { isCrossRepository: true }, { headRepository: { nameWithOwner: 'fork/repo' } },
    { headRefName: 'other' }, { headRefOid: env.EXPECTED_BASE }, { baseRefName: 'other' },
    { baseRefOid: env.EXPECTED_HEAD }, { isDraft: true }, { state: 'CLOSED' }, { mergeable: 'CONFLICTING' }]) {
    f.snapshots = [{ ...ready, ...change }];
    await assert.rejects(mergeDependencyPr(env), /PR|base|conflict/);
  }
  f.main = env.EXPECTED_HEAD;
  f.snapshots = [ready];
  await assert.rejects(mergeDependencyPr(env), /main/);
  assert.equal(f.merges, 0);
});

test('waits for actual workflow and job pairs, pending checks, clean merge and approvals', async t => {
  const f = fixture(t);
  const missing = [check('different', 'plugin'), ...checks.slice(1)];
  const status = { __typename: 'StatusContext', state: 'PENDING' };
  f.snapshots = [
    { ...ready, statusCheckRollup: missing },
    { ...ready, statusCheckRollup: [...checks, { ...check('lint', 'lint'), status: 'QUEUED' }] },
    { ...ready, statusCheckRollup: [...checks, status] },
    { ...ready, mergeable: 'UNKNOWN' }, { ...ready, mergeStateStatus: 'BLOCKED' },
    { ...ready, reviewDecision: 'REVIEW_REQUIRED' }, { ...ready, reviewRequests: [{}] },
    { ...ready, reviewDecision: 'APPROVED', latestReviews: [{ state: 'APPROVED' }],
      statusCheckRollup: [...checks, { ...status, state: 'SUCCESS' }] },
    merged,
  ];
  assert.equal(await mergeDependencyPr(env), 'merged');
  assert.equal(f.waits, 7);
  assert.equal(f.merges, 1);
});

test('blocks negative reviews, failed and skipped checks, and malformed responses', async t => {
  const f = fixture(t);
  for (const change of [{ reviewDecision: 'CHANGES_REQUESTED' }, { latestReviews: [{ state: 'CHANGES_REQUESTED' }] },
    { statusCheckRollup: [...checks, check('extra', 'job', 'SKIPPED')] },
    { statusCheckRollup: [...checks, check('extra', 'job', 'FAILURE')] },
    { statusCheckRollup: [...checks, { __typename: 'StatusContext', state: 'ERROR' }] },
    { statusCheckRollup: [...checks, null] }, { statusCheckRollup: null }, { latestReviews: null }]) {
    f.snapshots = [{ ...ready, ...change }];
    await assert.rejects(mergeDependencyPr(env), /review|check|Invalid/);
  }
  assert.equal(f.waits, 0);
  assert.equal(f.merges, 0);
});

test('times out without merging and rechecks the exact revision on every poll', async t => {
  const f = fixture(t);
  f.snapshots = [{ ...ready, statusCheckRollup: [] }];
  await assert.rejects(mergeDependencyPr(env), /Timed out/);
  assert.equal(f.reads, 30);
  assert.equal(f.waits, 29);
  f.reads = 0;
  f.snapshots = [{ ...ready, reviewDecision: 'REVIEW_REQUIRED' }, { ...ready, headRefOid: env.EXPECTED_BASE }];
  await assert.rejects(mergeDependencyPr(env), /PR/);
  assert.equal(f.merges, 0);
});

test('does not claim success or repeat a merge if GitHub has not confirmed it', async t => {
  const f = fixture(t);
  f.snapshots = [ready];
  await assert.rejects(mergeDependencyPr(env), /confirm/);
  assert.equal(f.merges, 1);
});
