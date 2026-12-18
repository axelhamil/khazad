# KZD-01 khazad.config.ts and khazad init

Epic E1 Project config and state. Size M. Phase 1.

## Why

Every setting today is a flag or an env var, so an agent or a CI job must rebuild the same command line each run. Claude-BugHunter fails closed on a committed scope file; khazad needs the equivalent: one validated file that says where the database URL comes from, where the Drizzle repo and schema live, which columns are tenant keys, the thresholds and the ignore list (gap 4). Later tickets (state, verify, autopilot, MCP, tenant checks) all read it.

## Scope

- `khazad.config.ts` loaded from the git root (or `--config`), schema validated by Zod in `@packages/contract`: database URL source (env var name or literal local URL, never a remote one), Drizzle repo dir and schema paths, tenant columns, thresholds, `failOn`, ignore list (rule id plus optional table or fingerprint).
- Precedence: flag over config over default; one resolver used by every command.
- `khazad init` scaffolds the file by reading the repo (drizzle config, compose file), never overwrites without `--force`.
- The local-only URL guard still runs on the resolved URL; config cannot relax it.

## Out of scope

- State files (KZD-02)
- Config for rules that do not exist yet; unknown keys are rejected, not ignored
- Remote or CI service URLs

## Acceptance criteria

- [x] `bun test apps/cli` has a test per precedence level (flag, config, default) for each key.
- [x] A config with an unknown key or a non-local URL exits `2` with a typed error code, covered by a test.
- [x] `khazad init` in a temp copy of `fixtures/drizzle-app` writes a config that `khazad probe` accepts, covered by a test.
- [x] `khazad --help` documents the file and `init`; the agent prompt mentions it (`pnpm check:agents`).
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- None.

## Touches

`apps/cli` (loader, init command), `packages/contract` (config schema), `tools/agents` prompt.

## Risks and notes

- Config in TS means executing user code to read it: load it with the same no-adversarial-input threat model as `--run`, say so in `SECURITY.md`, or accept JSON only for CI.
- Casing and key names are public contract: freeze them in `schemaVersion`.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
