import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CONTRACTS } from '../runtime/catalog/src/contracts.mts';
import { TCK_SUITES } from '../runtime/catalog/src/tck.mts';
import { isDirectEntrypoint } from '../runtime/lib/client.mts';
import { validateOperationSpec } from '../runtime/lib/codegen-core/index.mts';
import operations from '../operations.spec.json' with { type: 'json' };
import pin from '../runtime.lock.json' with { type: 'json' };
import pkg from '../runtime/package.json' with { type: 'json' };
import plugin from '../runtime/plugin.json' with { type: 'json' };

test('bundled lifecycle and marketplace contracts have matching conformance suites', () => {
  for (const id of ['plugin-lifecycle@0.2', 'marketplace-repository@0.1', 'marketplace-release@0.1']) {
    const contract = CONTRACTS.find(item => item.id === id);
    assert.ok(contract, `Missing contract ${id}`);
    const suite = TCK_SUITES[id];
    assert.equal(suite?.contract, id);
    assert.equal(suite.version, contract.version);
  }
});

test('bundled SDK recognizes a symlinked entrypoint without treating imports as launches', t => {
  const dir = mkdtempSync(join(tmpdir(), 'registry-entrypoint-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const alias = join(dir, 'provider.mts');
  symlinkSync(import.meta.filename, alias);
  assert.equal(isDirectEntrypoint(import.meta.url, alias), true);
  assert.equal(isDirectEntrypoint(new URL('../runtime/lib/client.mts', import.meta.url).href, alias), false);
});

test('the private runtime, plugin manifest and documented SDK checkout match the lock', () => {
  assert.equal(pkg.name, pin.source);
  assert.equal(pkg.private, true);
  assert.equal(pkg.version, pin.version);
  assert.equal(plugin.version, pin.version);
  const guide = readFileSync(new URL('../docs/getting-started/overview.md', import.meta.url), 'utf8');
  assert.ok(guide.includes(`[Harness SPI ${pin.version}](https://github.com/Helms-AI/harness-spi/tree/${pin.commit})`));
});

test('the bundled validator preserves Registry tool names, commands and write policy', () => {
  const spec = validateOperationSpec(operations);
  assert.equal(spec.service.id, operations.service.name);
  assert.deepEqual(
    spec.operations.map(op => [op.id, op.mcpName, op.cliCommand, op.readOnly]),
    operations.operations.map(op => [op.id, op.mcp.name, op.cli.path.join(' '), op.policy.access === 'read']),
  );
  const first = operations.operations[0];
  assert.ok(first);
  assert.throws(() => validateOperationSpec({ ...operations, operations: [first, first] }), /duplicate/i);
  assert.throws(() => validateOperationSpec({ ...operations, operations: [{ ...first, policy: {} }] }), /access/);
});
