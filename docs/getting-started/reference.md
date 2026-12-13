---
type: Reference
title: CLI and MCP reference
description: All fourteen tools, permissions, options and failure behavior.
status: stable
tags: [registry, reference, harness-spi]
generated:
  by: "process:registry-guide"
  at: "2026-12-13T21:16:00Z"
stale_after: "2027-06-13T21:16:00Z"
---

Call `node scripts/registry.mts ACTION --field value` or use an MCP tool named `registry_ACTION` with the same string fields. Square brackets mark optional fields. Read is the default. Develop includes read actions. Contribute includes both earlier modes. MCP exposes only enabled actions.

| Mode | Action | Fields | Effect |
| --- | --- | --- | --- |
| read | discover | — | Read the manifest, signing/search capabilities, and parsed contribution policy |
| read | search | [query], [trust], [cardinality], [status] | Query server `/v0.1/search` or fall back to static index with filters |
| read | providers | [query], [trust] | Search provider metadata |
| read | versions | id | List channel revisions |
| read | inspect | id, [version] | Verify Ed25519 JWKS signature (when advertised) and SHA-256 hashes, then return contract and available TCK |
| read | verify | dir | Compare a local lockfile with remote artifacts |
| develop | generate | id, [version], lang, out | Write ts, py or go client and lock |
| develop | init | id, out | Scaffold a contract and TCK |
| develop | validate | dir | Check local lint and matching test data |
| develop | diff | before, dir | Report compatibility changes between local pairs |
| develop | export | dir, out | Write two files for manual handoff |
| contribute | prepare | dir | Review exact proposed files and digest |
| contribute | submit | dir | Create a public fork, branch and draft PR |
| contribute | status | number | Read PR state via GitHub CLI |

## Process configuration

| CLI option | Environment variable | Default |
| --- | --- | --- |
| --registry | HARNESS_SPI_REGISTRY_URL | https://harness-spi.helms.ai |
| --mode | HARNESS_SPI_REGISTRY_MODE | read |
| --repository | HARNESS_SPI_REGISTRY_REPOSITORY | Hosted destination only |
| --approve | HARNESS_SPI_REGISTRY_APPROVAL | No submission permitted |
| --require-signature | HARNESS_SPI_REGISTRY_REQUIRE_SIGNATURE | Verify Ed25519 signature when JWKS is advertised; set `1` to fail closed on unsigned registries |
| --pinned-kid | HARNESS_SPI_REGISTRY_PINNED_KID | Accept any advertised Ed25519 key in JWKS; pin a specific key ID to fail closed on key changes |

Restart the MCP server after configuration changes. Approval is supplied by the operator outside tool arguments. Clear the digest after submission. A digest binds the proposed change and does not authenticate the person approving it. Keep shell and process configuration under your own control.

Use `help --mode contribute` for the full CLI list. Contract search queries an advertised `/v0.1/search` endpoint when available and falls back cleanly to local filtering over `/v0.1/contracts/index.json` on static mirrors, returning up to 100 records. Registry requests have a 15-second timeout and an 8 MiB response limit. Missing version or integrity data prevents generation. Local paths must stay below the working directory and cannot use hidden directories or symlinks. Outputs must be new directories.

## Maintainers

Run `npm run hooks:install` once per clone. When you stage changes to plugin versions or Forge metadata, `node scripts/check-lifecycle.mts` checks the Git index before the documentation checks run. You can run the same command from the repository root before committing.

The [Plugin Forge](https://github.com/Helms-AI/plugin-forge) 0.14.0 workflow compares the checkout with the baseline in `.forge/` on pull requests, every Monday and on manual runs. Review reported differences against the intended changes before updating the baseline. The marketplace package excludes the checker and baseline.

Both `.rules/config.json` and `site/deploy.config.json` select the public `plugin-full` pack from [ryanhelms/rulebook-global-hub](https://github.com/ryanhelms/rulebook-global-hub). Review the commit and file hashes in `.rules/hub-lock.json` when refreshing the pack. Rulebook 0.8.0 imports `AGENTS.md` through `.claude/rules/rulebook-agent-instructions.md` so project instructions stay out of the plugin root.

Run `npm ci && npm run verify` in the source repository. Re-pin with `node scripts/pin-runtime.mts --source ../harness-spi --commit "$FULL_COMMIT"` after reviewing upstream changes. Tests verify the runtime lock. Install site dependencies with authorized GitHub Packages access, then run `npm run site:test`. The marketplace includes runtime files, manifests, launchers and the skill. Documentation, site dependencies and test fixtures stay in the source repository.

See [installation](installation.md), [development](overview.md) and [reviewed submissions](contribute.md).
