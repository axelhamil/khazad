# KZD-41 The MCP server, usable by anyone from npm

Epic E7 MCP. Size L. Phase 7.

## Why

The server of KZD-14 starts from a checkout only, with five read only tools: nobody outside this repository can use it. And nothing stops the CLI, the server, the agent prompts and the docs from drifting apart.

## Scope

- `khazad mcp [--allow-writes] [--project DIR]`: the server ships in the npm package as its own `mcp.js`, started as a child process, so the CLI never loads the MCP SDK and the package declares no dependency.
- Tools: `probe`, `statements`, `investigate`, `explain`, `advise-index`, `compare`, `verify`, `audit`, `security`, `migrations-lint`, `rules`. Strict inputs, results cut to about 10,000 tokens, errors that say what to do next.
- Safety: no input names a database, a file, a setup or a snippet; SQL travels on stdin or in a private temporary file; a directory stays in the project; writes only with `--allow-writes`, decided by the person who starts the server.
- `--index-file` on `compare` and `verify`: a candidate index read from a file.
- Plugins, both opt-in: the OpenCode plugin option `mcp`, the Claude Code plugin `khazad-mcp`. The agents already measure with the CLI, which does more: the same tools twice would blur which one to use.
- `docs/mcp.md`: setup for Claude Code, OpenCode, Codex, Cursor, VS Code and Claude Desktop.
- `pnpm check:surfaces`: CI fails when the CLI, the MCP tools, the README, the MCP page or a quoted command disagree; what the server leaves out is written with its reason in `infra/checks/surface-exclusions.ts`.

## Out of scope

- HTTP transport: the server is a local process of the client.
- Drizzle and Prisma snippets as tools: a snippet is arbitrary code.

## Acceptance criteria

- [x] Tests first: tools over real stdio, write refused then allowed with the database unchanged, remote database refused, no temporary path in a result, one failing test per rule of `check:surfaces`.
- [x] `pnpm check:package` requires `mcp.js` and the licences of the bundled packages; no runtime dependency added.
- [x] The packed tarball installed outside the checkout answers on every tool against PostgreSQL 18, and refuses a remote URL and a write.
- [x] The `install-smoke` job of CI drives the installed server with an MCP client.
- [x] One real Claude Code session diagnoses a slow query with the tools alone.
- [x] README, docs site, `SECURITY.md`, `CONTRIBUTING.md`, the pull request template and the `AGENTS.md` files updated.
- [x] `verify` on a statement that writes, with `--allow-writes` (KZD-38): refused by default, the database unchanged either way.

## Depends on

- KZD-37: the plugins and the published package layout.
- KZD-38: `verify` on writes.

## Touches

`apps/mcp`, `apps/cli` (`mcp` command), `apps/opencode-plugin`, `plugins/khazad-mcp`, `.claude-plugin/`, `modules/measure` (`--index-file`), `packages/agents`, `packages/contract`, `infra/checks`, `infra/site`, `scripts/install-smoke.sh`, `.dependency-cruiser.cjs`.
