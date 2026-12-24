// Run from trusted main, with the base and dependency commit produced by this workflow.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import timers from 'node:timers/promises';

const repository = 'Helms-AI/harness-spi-registry';
const fields = [
  'number', 'state', 'isDraft', 'isCrossRepository', 'headRepository', 'baseRefName', 'baseRefOid',
  'headRefName', 'headRefOid', 'mergeable', 'mergeStateStatus', 'reviewDecision', 'reviewRequests',
  'latestReviews', 'statusCheckRollup',
];
interface Document { readonly [field: string]: unknown }
type Outcome = 'merged' | 'already merged';

function object(value: unknown): value is Document {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rows(value: unknown): readonly Document[] {
  assert(Array.isArray(value) && value.length < 100 && value.every(object), 'Invalid or truncated GitHub response');
  return value;
}

function checksPassed(pr: Document): boolean {
  // gh returns the status rollup for the latest commit together with headRefOid.
  const required = new Set(['ci/plugin', 'Plugin Forge check/check', 'deploy-site/build']);
  let pending = false;
  for (const check of rows(pr.statusCheckRollup)) {
    if (check.__typename === 'StatusContext') {
      assert(check.state === 'SUCCESS' || check.state === 'PENDING', 'Failed commit status check');
      if (check.state === 'PENDING') pending = true;
      continue;
    }
    assert(check.__typename === 'CheckRun' && typeof check.workflowName === 'string'
      && typeof check.name === 'string', 'Invalid check run');
    if (check.status !== 'COMPLETED') {
      pending = true;
      continue;
    }
    const job = check.workflowName + '/' + check.name;
    if (job === 'deploy-site/deploy' && check.conclusion === 'SKIPPED') continue;
    assert(check.conclusion === 'SUCCESS', 'Failed or skipped check ' + job);
    required.delete(job);
  }
  return !pending && required.size === 0;
}

function ready(pr: Document): boolean {
  assert(pr.state === 'OPEN' && pr.isDraft === false, 'Expected an open, non-draft PR');
  assert(pr.mergeable !== 'CONFLICTING', 'PR has conflicts');
  assert(pr.reviewDecision === '' || pr.reviewDecision === 'APPROVED' || pr.reviewDecision === 'REVIEW_REQUIRED',
    'PR blocked by review decision');
  for (const review of rows(pr.latestReviews)) {
    assert(review.state === 'APPROVED' || review.state === 'COMMENTED' || review.state === 'DISMISSED',
      'PR blocked by review');
  }
  return checksPassed(pr) && pr.reviewDecision !== 'REVIEW_REQUIRED' && rows(pr.reviewRequests).length === 0
    && pr.mergeable === 'MERGEABLE' && pr.mergeStateStatus === 'CLEAN';
}

function gh(token: string, ...args: string[]): string {
  return childProcess.execFileSync('gh', args, {
    encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'inherit'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GH_TOKEN: token, GH_PROMPT_DISABLED: '1' },
  });
}

export async function mergeDependencyPr(env: NodeJS.ProcessEnv): Promise<Outcome> {
  const { PR_NUMBER: number, EXPECTED_HEAD: head, EXPECTED_BASE: base, GH_TOKEN: read, GH_MERGE_TOKEN: write } = env;
  assert(number && /^[1-9]\d{0,9}$/.test(number) && head && /^[0-9a-f]{40}$/.test(head)
    && base && /^[0-9a-f]{40}$/.test(base) && read && write, 'Invalid dependency PR inputs');
  const target = [number, '--repo', 'github.com/' + repository];
  const inspect = (): Document => {
    const pr: unknown = JSON.parse(gh(read, 'pr', 'view', ...target, '--json', fields.join(',')));
    assert(object(pr) && pr.number === Number(number) && pr.isCrossRepository === false
      && object(pr.headRepository) && pr.headRepository.nameWithOwner === repository
      && pr.headRefName === 'chore/registry-dependencies' && pr.headRefOid === head
      && pr.baseRefName === 'main' && pr.baseRefOid === base, 'Dependency PR identity or base changed');
    return pr;
  };

  for (let attempt = 0; attempt < 30; attempt++) {
    if (attempt) await timers.setTimeout(20_000);
    const pr = inspect();
    if (pr.state === 'MERGED') return 'already merged';
    if (!ready(pr)) continue;
    const main = gh(read, 'api', '--hostname', 'github.com', 'repos/' + repository + '/git/ref/heads/main',
      '--jq', '.object.sha').trim();
    assert(main === base, 'Registry main advanced before merge');
    gh(write, 'pr', 'merge', ...target, '--squash', '--match-head-commit', head);
    assert(inspect().state === 'MERGED', 'GitHub did not confirm the merge');
    return 'merged';
  }
  throw new Error('Timed out waiting for dependency PR #' + number + ' checks, reviews or mergeability. Retry on the next sync.');
}

if (import.meta.main) console.log('Dependency PR ' + await mergeDependencyPr(process.env));
