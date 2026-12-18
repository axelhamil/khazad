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

- [ ] `pnpm check:agents` extended: manifest paths resolve and match the generated files (test with a broken path).
- [ ] Manifest validates against the current Claude Code plugin schema (read the docs first, cite the version).
- [ ] `claude plugin validate` or the documented equivalent passes locally, output recorded in the PR.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-06: plugin ships agents and commands

## Touches

new `.claude-plugin/`, `infra/checks`, `tools/agents`.

## Risks and notes

- Plugin schema evolves: pin the doc date in the ticket plan.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
