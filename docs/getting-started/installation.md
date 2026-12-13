---
type: Guide
title: Install and configure the plugin
description: Connect Claude Code, Codex, Antigravity or another MCP client.
status: stable
tags: [registry, installation, harness-spi]
generated:
  by: "process:registry-guide"
  at: "2026-12-13T08:35:00Z"
stale_after: "2027-06-13T00:00:00Z"
---

Use Node.js 24 or newer. The packaged plugin includes a checksum-pinned Harness SPI 0.13.0 runtime. You can run it without installing npm packages.

## Codex

```sh
codex plugin marketplace add Helms-AI/marketplace
codex plugin add harness-spi-registry@ryanhelms
```

## Claude Code

```text
/plugin marketplace add Helms-AI/marketplace
/plugin install harness-spi-registry@ryanhelms
```

The GitHub organization is Helms-AI. The installed catalog keeps its name `ryanhelms`. Skip registration if you already have it. Start a new session and ask “Show the stable messaging contract and its conformance tests.”

## Antigravity and other harnesses

From a marketplace checkout, copy `plugins/harness-spi-registry` into an unused `~/.gemini/config/plugins/harness-spi-registry` directory. The package includes `mcp_config.json`. For other stdio clients, configure the equivalent server and replace the absolute path with your actual checkout or installed package.

```json
{
  "mcpServers": {
    "harness-spi-registry": {
      "command": "node",
      "args": ["/absolute/path/to/scripts/registry.mts", "mcp"],
      "env": { "HARNESS_SPI_REGISTRY_MODE": "read" }
    }
  }
}
```

Start the process in the project directory. If automatic root discovery fails, point `HARNESS_SPI_REGISTRY_ROOT` at the installed plugin directory. If a host lacks MCP, call the same entry point as a CLI. Run `node scripts/registry.mts help` from a checkout.

## Choose a registry

The default is [the hosted registry](https://harness-spi.helms.ai/.well-known/harness-spi.json). Set `HARNESS_SPI_REGISTRY_URL` in the server environment or pass a CLI URL. HTTPS and loopback HTTP are supported. The selected registry must expose the Harness SPI v0.1 catalog routes. No registry credentials are sent and redirects are refused. A base path is supported.

```sh
node scripts/registry.mts discover --registry http://127.0.0.1:4173
```

Continue to [application development](overview.md) or [configuration reference](reference.md).
