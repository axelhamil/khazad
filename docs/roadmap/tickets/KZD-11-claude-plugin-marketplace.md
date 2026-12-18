# KZD-11 Claude Code plugin marketplace manifest

Epic E6 Distribution. Size S. Phase 2.

## Why

BugHunter installs through a plugin marketplace plus scripts (gap 6). For Claude Code users it is one command; the content already exists after KZD-06.

## Scope

- `.claude-plugin/marketplace.json` and plugin manifest listing the agent and commands from `tools/agents` (generated or referenced, never copied by hand).
- README install line.
- Check that the manifest paths exist.

## Out of scope

- Other harness marketplaces
- Publishing to a public directory

## Acceptance criteria

- [x] `pnpm check:agents` extended: manifest paths resolve and match the generated files (test with a broken path).
- [x] Manifest validates against the current Claude Code plugin schema (read the docs first, cite the version).
- [x] `claude plugin validate` or the documented equivalent passes locally, output recorded in the PR.
- [x] Full chain green (bench:run and the full test suite left to CI, machine limits): `pnpm check`, `pnpm type-check`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`.

## Depends on

- KZD-06: plugin ships agents and commands

## Touches

new `.claude-plugin/`, `infra/checks`, `tools/agents`.

## Risks and notes

- Plugin schema evolves: pin the doc date in the ticket plan.
- Execution: write an implementation plan first; this ticket carries no implementation plan.

## Delivered

Schema read on 2026-12-18 (code.claude.com plugin-marketplaces and manifest-reference, Claude Code 2.1.329). The repo root is the plugin (`source: "./"`); `plugin.json` lists the generated Claude files by path.
