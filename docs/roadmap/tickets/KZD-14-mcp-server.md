# KZD-14 apps/mcp: thin read-only MCP server

Epic E7 MCP. Size M. Phase 2.

## Why

BugHunter exposes a read-only HackerOne MCP server (gap 7) and the research roadmap lists a thin MCP over the modules. khazad as MCP lets any MCP client use probe, investigate and advise-index without a shell, with the same guards.

## Scope

- `apps/mcp`: composition root exposing read-only tools: `probe`, `investigate`, `advise-index`, `audit`, `rules`, each returning the JSON contract.
- Same local-only URL guard and rollback guarantees; no tool writes or accepts a URL override.
- Stdio transport; documented client config for Claude Code, OpenCode, Codex.

## Out of scope

- Write or apply tools
- Remote (HTTP) transport
- Business logic: the server only binds ports

## Acceptance criteria

- [x] Test over stdio: `tools/list` returns exactly the five tools; each returns output that validates against the contract schema.
- [x] Test: a call with a non-local URL or a write statement returns the typed error, database unchanged.
- [x] `pnpm check:boundaries` passes (apps/mcp imports modules only through its composition root).
- [x] `SECURITY.md` gains the MCP threat note (a client may be prompt injected: tools are read-only and rolled back).
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-01: config
- KZD-04: `rules` tool

## Touches

new `apps/mcp`, `apps/cli` shared container pieces if any (extract to a package only if used twice), `SECURITY.md`.

## Risks and notes

- Duplicated composition between cli and mcp: extract a shared binding package only when the second copy exists.
- MCP SDK is a runtime dependency, an exception to the no-runtime-dependency rule: update `AGENTS.md`.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
