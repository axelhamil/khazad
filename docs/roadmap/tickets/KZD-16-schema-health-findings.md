# KZD-16 Schema health as contract findings with Drizzle fixes

Epic E8 Coverage. Size M. Phase 2.

## Why

`modules/health` prints an audit section (unused, duplicate, redundant, invalid, unindexed FKs, bloat) but the agent and the PR check consume findings with rule ids and fixes. PgHero and splinter (research P1) show the checks; the Drizzle schema line is the khazad addition.

## Scope

- Emit audit results as `ContractFinding`s with rule ids (unused_index, duplicate_index, invalid_index, fk_without_index, bloat, and so on), severity and evidence.
- Fix suggestion as Drizzle schema lines (`index().on(...)`, removal) via the existing DDL renderer, never hand written SQL for indexes (owner rule).
- Safety: unused is relative to the stats reset shown; never propose dropping a constraint backing index.

## Out of scope

- Executing any DDL
- Table bloat rewrite advice beyond a pointer

## Acceptance criteria

- [ ] Each audit defect in `bench/` (the existing planted schema) now expects its rule id; plus controls (used index, index backing a unique constraint) expect none; `pnpm bench:run` 0 false alarm, 0 false keep.
- [ ] SARIF and JSON validate, new ids have fiches (`pnpm check:rules`).
- [ ] Test: a unique-constraint index is never reported unused or duplicate.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-04: new rule fiches and the check

## Touches

`modules/health`, `packages/contract`, `bench/`, `docs/rules/`.

## Risks and notes

- Contract change: ids are append only; keep the old audit sections for compatibility until a major schema version.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
