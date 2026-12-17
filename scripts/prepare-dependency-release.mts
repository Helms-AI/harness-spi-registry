// Prepare one patch for the dependency changes in a clean CI checkout. Forge owns the shared metadata.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface Document { readonly [key: string]: unknown }
interface Pin { readonly version: string; readonly commit: string }
interface Release { readonly updated: boolean; readonly version: string; readonly summary: string }
const plugin = 'harness-spi-registry';
const forgeFiles = [
  '.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.antigravity-plugin/plugin.json',
  'package.json', 'site/package.json', 'package-lock.json', 'site/package-lock.json', 'site/plugin.site.json',
  '.forge/baseline.json', '.forge/manifest.json', 'CHANGELOG.md', 'docs/log.md',
];

function document(value: unknown): Document {
  function isDocument(input: unknown): input is Document {
    return typeof input === 'object' && input !== null && !Array.isArray(input);
  }
  assert(isDocument(value), 'Invalid release metadata');
  return value;
}

function read(path: string): string {
  const stat = lstatSync(path);
  assert(stat.isFile() && stat.nlink === 1 && realpathSync(path) === resolve(path), 'Unsafe release path ' + path);
  return readFileSync(path, 'utf8');
}

function metadata(file: string, head = false): Document {
  const text = head ? execFileSync('git', ['show', 'HEAD:' + file], { encoding: 'utf8' }) : read(file);
  return document(JSON.parse(text));
}

function version(value: unknown): string {
  assert(typeof value === 'string' && /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(value), 'Expected a stable release version');
  return value;
}

function newer(next: string, prior: string): boolean {
  const base = prior.split('.');
  for (const [i, part] of next.split('.').entries()) {
    const previous = base[i];
    if (previous !== undefined && part !== previous) return BigInt(part) > BigInt(previous);
  }
  return false;
}

function pin(head: boolean): Pin {
  const { source, commit, version: release } = metadata('runtime.lock.json', head);
  assert(source === 'harness-spi' && typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit), 'Invalid runtime pin');
  return { version: version(release), commit };
}

function packageChanges(prefix: string): string[] {
  const file = prefix + 'package.json';
  const before = metadata(file, true);
  const after = metadata(file);
  const updates: string[] = [];
  for (const section of ['dependencies', 'optionalDependencies', 'devDependencies']) {
    const previous = document(before[section] ?? {});
    for (const [name, spec] of Object.entries(document(after[section] ?? {}))) {
      if (!name.startsWith('@helms-ai/') || previous[name] === spec) continue;
      const old = previous[name];
      assert(/^@helms-ai\/[a-z0-9._-]+$/.test(name) && typeof spec === 'string' && typeof old === 'string',
        'Invalid dependency update');
      const next = version(spec.replace(/^[~^]/, ''));
      assert(newer(next, version(old.replace(/^[~^]/, ''))), 'Refusing a dependency downgrade');
      const lockfile = prefix + 'package-lock.json';
      const locked = document(metadata(lockfile).packages);
      const resolved = version(document(locked['node_modules/' + name]).version);
      const prior = document(metadata(lockfile, true).packages);
      const installed = version(document(prior['node_modules/' + name]).version);
      assert(document(document(locked[''])[section])[name] === spec && !newer(next, resolved)
        && !newer(installed, resolved), 'Stale or downgraded lockfile for ' + name);
      updates.push(name + ' ' + resolved);
    }
  }
  return updates;
}

function registryEdits(from: string, to: string, old: Pin, next: Pin): Map<string, string> {
  const edits = new Map<string, string>();
  // Only replace the specific version literals. Preserve single-line JSON schemas and CLI arguments.
  const launcher = read('.mcp.json');
  const server = document(document(document(JSON.parse(launcher)).mcpServers)[plugin]);
  const args = server.args;
  assert(Array.isArray(args) && args.at(-1) === from, 'Unexpected .mcp.json launcher');
  const spec = read('operations.spec.json');
  const service = document(document(JSON.parse(spec)).service);
  assert(service.name === plugin && service.version === from, 'Unexpected operation metadata');
  for (const [path, source] of [['.mcp.json', launcher], ['operations.spec.json', spec]] as const) {
    const literal = JSON.stringify(from);
    assert(source.split(literal).length === 2, 'Ambiguous version in ' + path);
    edits.set(path, source.replace(literal, JSON.stringify(to)));
  }
  const tools = read('lib/tools.mts');
  const fallback = "'" + from + "'";
  assert(tools.split(fallback).length === 3, 'Unexpected lib/tools.mts version fallbacks');
  edits.set('lib/tools.mts', tools.replaceAll(fallback, "'" + to + "'"));
  if (old.version !== next.version) {
    const midnight = (date: Date): string => date.toISOString().slice(0, 10) + 'T00:00:00Z';
    const now = new Date();
    const stale = new Date(now);
    stale.setUTCMonth(stale.getUTCMonth() + 6);
    for (const file of ['installation', 'overview']) {
      const path = 'docs/getting-started/' + file + '.md';
      const source = read(path);
      const label = 'Harness SPI ' + old.version;
      const tree = 'https://github.com/Helms-AI/harness-spi/tree/';
      assert(source.includes(label) && (file !== 'overview' || source.includes(tree + old.commit))
        && /^  at: ".+"$/m.test(source) && /^stale_after: ".+"$/m.test(source), 'Stale guide ' + path);
      edits.set(path, source.replace(label, 'Harness SPI ' + next.version).replace(tree + old.commit, tree + next.commit)
        .replace(/^  at: ".+"$/m, '  at: "' + midnight(now) + '"')
        .replace(/^stale_after: ".+"$/m, 'stale_after: "' + midnight(stale) + '"'));
    }
  }
  return edits;
}

function prepareWithForge(release: Release): void {
  const cli = process.env.PLUGIN_FORGE_CLI;
  assert(cli, 'Set PLUGIN_FORGE_CLI to the pinned Plugin Forge entrypoint');
  const args = [resolve(cli), 'prepare-release', '--repo', '.', '--version', release.version, '--note', release.summary];
  const run = (...flags: string[]): Document => document(JSON.parse(execFileSync(process.execPath, [...args, ...flags],
    { encoding: 'utf8' })));
  const plan = run('--dry-run');
  const { planDigest, changes } = plan;
  assert(plan.ok === true && plan.intent === 'prepare-release' && typeof planDigest === 'string'
    && /^[a-f0-9]{64}$/.test(planDigest) && Array.isArray(changes), 'Invalid Forge plan');
  const paths = changes.map((change: unknown) => {
    const edit = document(change);
    assert.equal(edit.action, 'update', 'Unexpected Forge plan action');
    return edit.path;
  });
  assert.deepEqual(paths.sort(), [...forgeFiles].sort(), 'Unexpected Forge plan paths');
  const result = run('--apply', '--plan-digest', planDigest);
  assert(result.ok === true && result.planDigest === planDigest && Array.isArray(result.changedFiles), 'Forge apply failed');
  assert.deepEqual(result.changedFiles.sort(), paths, 'Forge changed unexpected files');
}

function prepare(): Release {
  const original = metadata('package.json', true);
  const current = metadata('package.json');
  assert(original.name === plugin && current.name === plugin, 'Run in the Registry checkout');
  const from = version(original.version);
  const old = pin(true);
  const next = pin(false);
  const changes = [...packageChanges(''), ...packageChanges('site/')];
  if (old.version !== next.version || old.commit !== next.commit) {
    assert(newer(next.version, old.version) && next.commit !== old.commit, 'Refusing a runtime downgrade or retarget');
    changes.unshift('Harness SPI ' + next.version);
  }
  if (!changes.length) return { updated: false, version: from, summary: 'Dependencies are current.' };
  const to = from.replace(/\d+$/, patch => String(BigInt(patch) + 1n));
  const summary = 'Use ' + changes.join(', ') + '.';
  if (current.version === to) {
    const releases = metadata('site/plugin.site.json').releases;
    assert(Array.isArray(releases) && document(releases[0]).version === to && document(releases[0]).summary === summary,
      'Existing release differs from pending updates');
    return { updated: false, version: to, summary };
  }
  assert.equal(current.version, from, 'Unexpected Registry version');
  const release: Release = { updated: true, version: to, summary };
  const edits = registryEdits(from, to, old, next);
  prepareWithForge(release);
  for (const [path, contents] of edits) writeFileSync(path, contents);
  return release;
}

const release = prepare();
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `updated=${release.updated}\nversion=${release.version}\nsummary=${release.summary}\n`);
}
console.log(JSON.stringify(release));
