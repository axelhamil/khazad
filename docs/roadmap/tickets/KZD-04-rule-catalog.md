# KZD-04 Rule catalog: one fiche per rule id and khazad rules

Epic E2 Knowledge. Size M. Phase 1.

## Why

Findings name a rule id and nothing explains it: the agent guesses why a node is slow and the user cannot learn. Claude-BugHunter's strength is 85 on-demand skills, one per vulnerability class, though its own eval shows large always-loaded skills add little inside agents (gap 2). khazad has 20 rule ids and will grow, so a fiche per rule, served on demand, is the right shape. It is harness agnostic because the CLI prints it.

## Scope

- `docs/rules/<rule_id>.md` per `RULE_IDS` entry: why it is slow, how to read it in the plan, the Drizzle fix, PG version notes (13 to 19), threshold and its rationale.
- `khazad rules` lists ids with one line each; `khazad rules <id>` prints the fiche (`--json` too).
- `pnpm check:rules`: fails when a rule id has no fiche or a fiche has no rule id; wired in the pre-push chain and CI.
- Fiches are the single source for the docs site (KZD-13) and the agent prompt (KZD-05).

## Out of scope

- Changing the agent prompt (KZD-05)
- New rules (each later rule ticket ships its own fiche)

## Acceptance criteria

- [x] `pnpm check:rules` passes; adding a fake id to `RULE_IDS` or a stray fiche makes it fail (tested in `infra/checks`).
- [x] `khazad rules sort_spills_to_disk` prints the fiche; an unknown id exits `2`; both tested.
- [x] Every fiche has the same headings, enforced by the check.
- [x] CI and `.husky/pre-push` both run the new check (kept in sync, per `AGENTS.md`).
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- None.

## Touches

new `docs/rules/`, `infra/checks`, `apps/cli`, `packages/contract` (rule ids source), `.github/workflows/ci.yml`.

## Risks and notes

- Fiche text for a PG version note must be checked against the docs, not remembered; cite the source URL in each fiche.
- Fiche size drives KZD-05's token budget: keep each short.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
