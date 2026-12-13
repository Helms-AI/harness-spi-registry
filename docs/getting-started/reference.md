---
type: Reference
title: CLI and MCP reference
description: All fourteen tools, permissions, options and failure behavior.
status: stable
tags: [registry, reference, harness-spi]
generated:
  by: "process:registry-guide"
  at: "2026-12-13T05:56:33Z"
stale_after: "2027-06-13T05:56:33Z"
---

Call `node scripts/registry.mts ACTION --field value` or use an MCP tool named `registry_ACTION` with the same string fields. Square brackets mark optional fields. Read is the default. Develop includes read actions. Contribute includes both earlier modes. MCP exposes only enabled actions.

| Mode | Action | Fields | Effect |
| --- | --- | --- | --- |
| read | discover | — | Read the manifest and parsed contribution policy |
| read | search | [query] | Search contract metadata |
| read | providers | [query] | Search provider metadata |
| read | versions | id | List channel revisions |
| read | inspect | id, [version] | Verify hashes and return contract and available TCK |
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

Restart the MCP server after configuration changes. Approval is supplied by the operator outside tool arguments. Clear the digest after submission. A digest binds the proposed change and does not authenticate the person approving it. Keep shell and process configuration under your own control.

Use `help --mode contribute` for the full CLI list. Search matches all query terms locally against the selected index, returning up to 100 records. Registry requests have a 15-second timeout and an 8 MiB response limit. Missing version or integrity data prevents generation. Local paths must stay below the working directory and cannot use hidden directories or symlinks. Outputs must be new directories.

## Maintainers

Both `.rules/config.json` and `site/deploy.config.json` select the public `plugin-full` pack from [ryanhelms/rulebook-global-hub](https://github.com/ryanhelms/rulebook-global-hub). Review the commit and file hashes in `.rules/hub-lock.json` when refreshing the pack. Rulebook 0.8.0 imports `AGENTS.md` through `.claude/rules/rulebook-agent-instructions.md` so project instructions stay out of the plugin root.

Run `npm ci && npm run verify` in the source repository. Re-pin with `node scripts/pin-runtime.mts --source ../harness-spi --commit "$FULL_COMMIT"` after reviewing upstream changes. Tests verify the runtime lock. Install site dependencies with authorized GitHub Packages access, then run `npm run site:test`. The marketplace includes runtime files, manifests, launchers and the skill. Documentation, site dependencies and test fixtures stay in the source repository.

See [installation](installation.md), [development](overview.md) and [reviewed submissions](contribute.md).
