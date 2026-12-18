# KZD-06 Harness-agnostic slash commands and unified install

Epic E3 Workflows. Size M. Phase 1.

## Why

Users reach BugHunter through 16 slash commands; khazad has one agent and a CLI, so the entry is unclear (gap 1). Commands must be generated for each harness from one source like agents are, so Claude Code, OpenCode and Codex all get the same workflows.

## Scope

- Command sources in `tools/agents` (neutral) for `/khazad-audit`, `/khazad-pr` (changed Drizzle code against the local database), `/khazad-slow` (top statements to investigation). `/khazad-autopilot` arrives with KZD-07.
- Adapters: Claude Code commands, OpenCode commands, Codex prompts or skills per its current docs (read them, use only documented fields).
- `khazad agents install` also installs commands; `khazad install` as the primary name, `agents install` kept as alias (decide in the ticket plan, justify).
- Same install modes as agents (`--dir`, `--copy`, `--force`).

## Out of scope

- Autopilot command (KZD-07)
- Plugin marketplace manifest (KZD-11)
- Publishing `tools/` (KZD-12)

## Acceptance criteria

- [x] `pnpm check:agents` fails when a generated command differs from its source (test with a tampered file).
- [x] Install test into a temp dir for each harness lists the command files at the documented locations.
- [x] Old `khazad agents install` still works, tested.
- [x] No command file contains a personal path or client name (grep test, also enforced later by KZD-23).
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- None.

## Touches

`tools/agents`, `packages/agents`, `apps/cli` (install command).

## Risks and notes

- Codex has no per-command read-only enforcement: state it in the command text, as the agent adapter does.
- Command names are public: pick the prefix once.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
