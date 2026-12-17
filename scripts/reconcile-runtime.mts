// Publication events only wake the reconciler. Resolve all release data from trusted repositories.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repository = 'https://github.com/Helms-AI/harness-spi';
const marker = 'repos/Helms-AI/marketplace/contents/plugins/harness-spi/.vendored-from?ref=main';
const stable = /^(?:0|[1-9]\d{0,14})(?:\.(?:0|[1-9]\d{0,14})){2}$/;
const fullSha = /^[a-f0-9]{40}$/;

type Command = (program: string, args: readonly string[]) => string;
export interface RuntimeRequest {
  readonly root: string;
  readonly output?: string | undefined;
  readonly run?: Command;
}
interface Revision {
  readonly version: string;
  readonly commit: string;
}
export interface RuntimeResult extends Revision {
  readonly updated: boolean;
}

const execute: Command = (program, args) =>
  execFileSync(program, args, { encoding: 'utf8', timeout: 120_000, stdio: 'pipe' });

function readLock(root: string): Revision {
  const lock: unknown = JSON.parse(readFileSync(join(root, 'runtime.lock.json'), 'utf8'));
  if (!lock || typeof lock !== 'object' || !('source' in lock) || lock.source !== 'harness-spi' ||
      !('version' in lock) || typeof lock.version !== 'string' || !stable.test(lock.version) ||
      !('commit' in lock) || typeof lock.commit !== 'string' || !fullSha.test(lock.commit)) {
    throw new Error('Invalid runtime lock');
  }
  return { version: lock.version, commit: lock.commit };
}

function published(run: Command): Revision {
  const api = (...args: string[]): string => run('gh', ['api', '--hostname', 'github.com', ...args]);
  const raw = api('-H', 'Accept: application/vnd.github.raw+json', marker);
  const match = /^v([\d.]+) ([0-9a-f]{7,40})\r?\n?$/.exec(raw);
  const version = match?.[1];
  const prefix = match?.[2];
  if (!version || !stable.test(version) || !prefix) throw new Error('Invalid Harness SPI marketplace provenance');
  const commit = api('repos/Helms-AI/harness-spi/commits/' + prefix, '--jq', '.sha').trim();
  if (!fullSha.test(commit) || !commit.startsWith(prefix)) throw new Error('Unresolved Harness SPI commit');
  return { version, commit };
}

function apply(root: string, run: Command, { commit, version }: Revision): void {
  const source = mkdtempSync(join(tmpdir(), 'registry-spi-'));
  const git = (...args: string[]): string => run('git', ['--no-replace-objects', '-C', source, ...args]);
  try {
    // Fetch main into a bare repository. Never check out or run the incoming source.
    git('init', '--bare', '--quiet');
    git('fetch', '--quiet', '--no-tags', repository + '.git', 'refs/heads/main');
    git('merge-base', '--is-ancestor', commit, 'FETCH_HEAD');
    for (const file of ['package.json', 'plugin.json', '.claude-plugin/plugin.json']) {
      const meta: unknown = JSON.parse(git('show', commit + ':' + file));
      if (!meta || typeof meta !== 'object' || !('name' in meta) || meta.name !== 'harness-spi' ||
          !('version' in meta) || meta.version !== version ||
          (file === '.claude-plugin/plugin.json' && (!('repository' in meta) || meta.repository !== repository))) {
        throw new Error('Unexpected Harness SPI manifest in ' + file);
      }
    }
    run(process.execPath, [join(root, 'scripts/pin-runtime.mts'), '--source', source, '--commit', commit]);
    const pin = readLock(root);
    if (pin.commit !== commit || pin.version !== version) throw new Error('Runtime pin did not match the published release');
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
}

export function reconcileRuntime(request: RuntimeRequest): RuntimeResult {
  const { root, run = execute, output } = request;
  run(process.execPath, [join(root, 'scripts/pin-runtime.mts'), '--check']);
  const current = readLock(root);
  const next = published(run);
  if (next.version === current.version && current.commit !== next.commit) {
    throw new Error('Refusing to retarget a published Harness SPI version');
  }
  const updated = next.version.localeCompare(current.version, 'en', { numeric: true }) > 0;
  if (updated) apply(root, run, next);
  const { version, commit } = updated ? next : current;
  if (output) appendFileSync(output, `updated=${updated}\nversion=${version}\ncommit=${commit}\n`);
  return { updated, version, commit };
}

if (import.meta.main) {
  const result = reconcileRuntime({
    root: resolve(import.meta.dirname, '..'),
    output: process.env.GITHUB_OUTPUT,
  });
  console.log(JSON.stringify(result));
}
