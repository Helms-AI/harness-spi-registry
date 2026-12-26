# Documentation Log

## 2026-12-26

- [Version 0.2.5](index.md) — Use Harness SPI 0.18.0.

## 2026-12-24

- [Version 0.2.4](index.md) — Use Harness SPI 0.17.0.

## 2026-12-17

- Documented the [live SPI delivery test](getting-started/reference.md#test-spi-delivery) for checking GitHub App access without releasing a plugin.

- [Version 0.2.3](index.md) — Use @helms-ai/tokens 0.15.3.

- Documented how [dependency updates](getting-started/reference.md#dependency-updates) verify published SPI revisions, refresh npm lockfiles and release a single patch through a checked pull request.

- [Version 0.2.2](index.md) — Bundle Harness SPI 0.16.1 with the plugin lifecycle and marketplace read contracts, their conformance suites and symlink-safe provider startup.

## 2026-12-14

- Version 0.2.1 uses the `helms-ai` marketplace name in install commands. The Codex launcher finds the plugin under either catalog name.

- Added canonical `operations.spec.json` (`OperationSpec v1`) declaring all 14 `registry_*` operations, vendored it in `vendor.json`, added read-only guard support (`HARNESS_SPI_REGISTRY_READ_ONLY=true`, `--read-only`, and `x-mcp-read-only`) in [CLI and MCP reference](getting-started/reference.md), and added a 5-layer conformance test gate.

## 2026-12-13

- Synced the shared Rulebook guidance with the current Helms AI package names and GitHub organization.

- Added [maintainer checks](getting-started/reference.md#maintainers) for staged metadata and documented how Plugin Forge reports drift on pull requests.
- Version 0.2.0 adds Ed25519 JWKS signature verification on `/v0.1/integrity.json`, server `/v0.1/search` with static-index fallback and filters, and pins [Harness SPI 0.13.0](getting-started/installation.md).
- Updated the [bundled runtime](getting-started/installation.md) and [client setup](getting-started/overview.md) to Harness SPI 0.11.1 for the corrected public Rulebook examples.
- Switched the [project and site](getting-started/reference.md) to the public `plugin-full` pack from `ryanhelms/rulebook-global-hub` and regenerated the lockfile and harness instructions.

## 2026-12-12

- Documented [SDK linking and generated client tests](getting-started/overview.md#integrate-the-generated-code) and removed repeated article headings.
- Released the 0.1.0 guides for [installation](getting-started/installation.md), [application development](getting-started/overview.md), [reviewed contributions](getting-started/contribute.md) and the [CLI and MCP tools](getting-started/reference.md).
