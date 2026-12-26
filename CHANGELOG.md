# Changelog

## 0.2.5 (2026-12-26)

- Use Harness SPI 0.18.0.

## 0.2.4 (2026-12-24)

- Use Harness SPI 0.17.0.

## 0.2.3 (2026-12-17)

- Use @helms-ai/tokens 0.15.3.

## 0.2.2 (2026-12-17)

- Bundle Harness SPI 0.16.1 with the plugin lifecycle and marketplace read contracts, their conformance suites and symlink-safe provider startup.

## 0.2.1 (2026-12-14)

- Install commands use the `helms-ai` marketplace name. The marketplace catalog was renamed from `ryanhelms`.

## 0.2.0 — 2026-12-13

- Verify Ed25519 JWKS signatures on `/v0.1/integrity.json` during inspection, with optional `--require-signature` and `--pinned-kid` enforcement.
- Query advertised server `/v0.1/search` endpoints with `trust`, `cardinality`, and `status` filters and fall back cleanly to `/v0.1/contracts/index.json` on static mirrors.
- Updated the pinned Harness SPI runtime to 0.13.0.

## 0.1.1 — 2026-12-13

- Updated the pinned Harness SPI runtime to 0.11.1. Rulebook Engine 0.1.1 examples use the public hub for subscriptions and rule sources.

## 0.1.0 — 2026-12-12

- Browse registries and verify immutable contract and TCK hashes through CLI and MCP.
- Generate typed clients with a Harness SPI lockfile, scaffold contracts and compare revisions.
- Prepare, export and submit reviewed two-file proposals using explicit digest approval.
