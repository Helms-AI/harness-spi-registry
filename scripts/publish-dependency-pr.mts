// This workflow only publishes a single patch branch. The PR gates run on its exact commit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const repo = 'Helms-AI/harness-spi-registry';
const branch = 'chore/registry-dependencies';
const ref = 'refs/heads/' + branch;
const files = [
  '.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.antigravity-plugin/plugin.json',
  'package.json', 'package-lock.json', 'site/package.json', 'site/package-lock.json', 'site/plugin.site.json',
  '.forge/manifest.json', '.forge/baseline.json', 'CHANGELOG.md', 'docs/log.md', '.mcp.json', 'operations.spec.json',
  'lib/tools.mts', 'runtime', 'runtime.lock.json', 'docs/getting-started/overview.md', 'docs/getting-started/installation.md',
];

function run(command: 'git' | 'gh', ...args: string[]): string {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function remote(name: string): string {
  return run('git', 'ls-remote', '--heads', 'origin', name).split(/\s/)[0] ?? '';
}

const { EXPECTED_BASE: base, VERSION: version, SUMMARY: summary, GITHUB_OUTPUT: output } = process.env;
assert(base && /^[0-9a-f]{40}$/.test(base) && base === run('git', 'rev-parse', 'HEAD')
  && base === remote('refs/heads/main'), 'Registry main has advanced');
assert(output && version && /^\d+\.\d+\.\d+$/.test(version) && summary && !/[\r\n]/.test(summary), 'Invalid release');
const title = 'fix: release Registry ' + version + ' with updated dependencies';
const body = summary + '\n\nGenerated from main at ' + base.slice(0, 7) + '. The workflow verifies checks and reviews before merging.';
const previous = remote(ref);
run('git', 'add', '--', ...files);
const tree = run('git', 'write-tree');
assert(tree !== run('git', 'rev-parse', 'HEAD^{tree}'), 'Empty dependency release');
if (previous) run('git', 'fetch', '--quiet', '--no-tags', 'origin', ref);
let head = previous;
if (!previous || run('git', 'rev-parse', previous + '^{tree}') !== tree || run('git', 'rev-parse', previous + '^') !== base) {
  run('git', '-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit', '-m', title, '-m', summary);
  head = run('git', 'rev-parse', 'HEAD');
  run('git', '-c', 'credential.https://github.com.helper=!gh auth git-credential', 'push',
    '--force-with-lease=' + ref + ':' + previous, 'origin', 'HEAD:' + ref);
}

let number = run('gh', 'pr', 'list', '--repo', repo, '--head', branch, '--base', 'main', '--state', 'open',
  '--json', 'number', '--jq', '.[].number');
if (number) {
  assert(/^[1-9]\d*$/.test(number), 'Expected a unique dependency PR');
  if (previous !== head) run('gh', 'api', 'repos/' + repo + '/pulls/' + number, '--method', 'PATCH',
    '-f', 'title=' + title, '-f', 'body=' + body);
} else {
  const url = run('gh', 'pr', 'create', '--repo', repo, '--head', branch, '--base', 'main', '--title', title, '--body', body);
  number = url.split('/').at(-1) ?? '';
  assert(/^[1-9]\d*$/.test(number), 'Expected a new dependency PR');
}
console.log('https://github.com/' + repo + '/pull/' + number);
appendFileSync(output, 'number=' + number + '\nhead=' + head + '\n');
