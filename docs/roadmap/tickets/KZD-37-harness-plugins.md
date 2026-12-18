# KZD-37 Harness plugins: khazad inside OpenCode and Claude Code, always up to date

Epic E6 Distribution. Size L. Phase 6.

## Why

`khazad install` copies files that age, and the CLI is a second, global install that drifts from them. A harness plugin installs both once, at one version, and lets the harness update them.

## Scope

- OpenCode: the npm package exports a plugin that registers the generated agents and commands and puts its own `khazad` on the agent's `PATH`. Works from npm (`khazad@latest`) and from a checkout (local folder, source).
- Claude Code: the plugin carries a version bumped by release-please and a `bin/khazad` that runs the npm release of that version.
- `khazad install --uninstall`: removes what khazad wrote, to switch to a plugin in one command.
- No model forced on OpenCode: the agents inherit the session's; the plugin option `model` and `khazad install --harness opencode --model` set one.
- README leads with the two plugin installs; `khazad install` stays for Codex and manual setups.

## Out of scope

- The MCP server in the Claude Code plugin: `apps/mcp` is not in the npm package.
- `khazad autopilot` from a plain terminal with the plugin only: it still looks for the files of `khazad install`.
- A Codex plugin.

## Acceptance criteria

- [x] Tests first: plugin registration, command arguments, the `khazad` on `PATH`, uninstall (copies, links, hand written files, skill folders), version drift between plugin, shim and package.
- [x] OpenCode 2.6.4 with a throwaway home loads the plugin from the package through a local npm registry (`khazad@latest`), from the unpacked package and from the checkout: 2 agents, 5 commands, `khazad` resolved to the plugin's own.
- [x] Claude Code 2.1.352 with a throwaway config: `claude plugin validate` passes, marketplace add and install work, version and agents listed.
- [x] `pnpm check:package` requires the plugin and the shim in the tarball; no runtime dependency added.
- [x] README, `docs/plugins.md`, `--help` and the `AGENTS.md` files updated.

## Depends on

- KZD-11: Claude Code plugin manifest.
- KZD-12: npm publishing.
- KZD-36: the autopilot puts its own `khazad` on a spawned agent's `PATH`; the plugin leaves it first.

## Touches

`apps/opencode-plugin`, `bin/khazad`, `packages/agents`, `apps/cli` (install), `packages/contract` (install output), `.claude-plugin/`, `infra/checks`, `infra/site`, `release-please-config.json`.
