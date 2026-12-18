# KZD-05 Agent prompt loads fiches on demand with a token budget

Epic E2 Knowledge. Size M. Phase 2.

## Why

The `sql-optimizer` prompt must stay small: BugHunter measured 12 to 15k tokens per skill with little gain in agents, so it keeps skills off by default (gap 2). The agent should call `khazad rules <id>` only for rule ids present in its dossier instead of carrying every explanation.

## Scope

- Prompt source in `tools/agents` instructs: read the dossier, then `khazad rules <id>` for each finding rule it will act on.
- Regenerated adapters for Claude Code, OpenCode, Codex (`pnpm check:agents --write`).
- Token budget check: the prompt (and any generated adapter) under a stated limit, measured by a deterministic estimator, failing the check when exceeded.

## Out of scope

- The verifier agent (KZD-26)
- Real agent runs (KZD-22)

## Acceptance criteria

- [ ] `pnpm check:agents` passes and a test asserts the prompt references `khazad rules`.
- [ ] A test fails when the prompt exceeds the budget constant (verified by temporarily over-length input in the test).
- [ ] The prompt contains no per-rule explanation text (test greps for fiche headings).
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-04: needs the fiches and `khazad rules`

## Touches

`tools/agents`, `packages/agents`, `infra/checks`.

## Risks and notes

- Token estimation is approximate: use a fixed ratio and say so, the point is a ratchet, not a precise count.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
