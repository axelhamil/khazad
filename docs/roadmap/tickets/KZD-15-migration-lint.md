# KZD-15 modules/migration-lint: drizzle-kit migration lint and lock table

Epic E8 Coverage. Size L. Phase 2.

## Why

Research P1 (`docs/research/report.md`, migration_safety notes): migrations that take ACCESS EXCLUSIVE locks or rewrite tables are the top production incident for Drizzle teams, and no tool covers drizzle-kit output. squawk and eugene show the rules and the trace approach.

## Scope

- `khazad migrations lint [dir]`: parse drizzle-kit SQL migrations, flag statements by lock level and table rewrite per PG version (13 to 19), with a safer rewrite as SQL or Drizzle lines.
- Lock and rewrite table validated by trace: run each statement on a container per version, read `pg_locks` and relfilenode change, committed in a table that CI re-checks.
- Rules reimplemented, not copied (credits in `NOTICE.md`).
- New rule ids appended to the contract, each with a fiche (KZD-04).

## Out of scope

- Applying migrations
- Non drizzle-kit tools
- Data migrations

## Acceptance criteria

- [x] One planted migration per rule in `bench/` (for example NOT NULL add column with default pre-PG11 semantics, index without CONCURRENTLY, type change rewrite) plus a safe control per rule; `pnpm bench:run` 0 false alarm, 0 false keep.
- [x] Trace test (PG 13 and 18 at least, full range in a CI matrix job) confirms the committed lock table; a wrong table entry fails it.
- [x] `pnpm check:rules` passes with the new ids.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-01: migrations path from config
- KZD-04: new rule fiches and the check

## Touches

new `modules/migration-lint`, `packages/contract` (rule ids), `packages/test` (multi-version container helper), `bench/`, `docs/rules/`.

## Risks and notes

- Running PG 13 to 19 images in CI is slow: matrix only the trace job, nightly or on path change.
- Splitting candidate: lint rules first, trace validation second, if the plan runs long.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
