# Harness SPI Registry

Find a reusable contract, inspect its conformance tests, and generate a version-pinned TypeScript, Python or Go client. Propose a new contract through a reviewed GitHub pull request.

Requires Node.js 24 or newer. The plugin starts in read mode. Only GitHub submissions and PR status need an authenticated GitHub CLI.

```sh
codex plugin marketplace add Helms-AI/marketplace
codex plugin add harness-spi-registry@helms-ai
```

For Claude Code, add `Helms-AI/marketplace` with `/plugin marketplace add` and run `/plugin install harness-spi-registry@helms-ai`. For any stdio MCP client, launch `node /absolute/path/to/scripts/registry.mts mcp` from the intended workspace.

Try “Find messaging contracts and show me the current stable version, trust and tests.” For local CLI use from a checkout, run `node scripts/registry.mts help --mode contribute`.

[Developer guide](https://harness-spi-registry.helms.ai/docs) · [Source documentation](docs/index.md) · [Community submissions](https://github.com/Helms-AI/harness-spi-community)
