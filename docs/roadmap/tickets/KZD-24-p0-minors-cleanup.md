# KZD-24 P0 deferred minors cleanup

Epic E10 Governance. Size M. Phase 1.

## Why

P0 shipped with minors consciously deferred (P0 progress ledger). Left alone they become the paper cuts of the first users. They are grouped by area so one pass fixes them without touching detection. Verify each against the current code first: some may already be fixed.

## Scope

- CLI: usage error exit code `1` to `2` and its pinned test; bare binary prints help on stdout with exit `2`; `db: not connected` header on `install`; no test for a prod URL with `--json`; `session.close()` failing in `finally` must not mask the real error; rule in `modules/AGENTS.md` on which `SqloptError` kind to throw (and leftover `sqlopt` names).
- Contract: itemize catalog rows (`CatalogRow` open records for probe settings, extensions, tables, stats, audit, statements); `satisfies` on drizzle measured and compare branches; real `--json` tests for stats and statements.
- Install: if/else chain in `install.ts`, temp file left when rename fails.
- Bench and CI: container leak when `waitReady` fails (`eval-database.ts`), unread stderr pipe in `run.ts`, `--url` recreating `khazad_eval` on any local server, no defect expecting a reject; CI hypopg image built but tests use alpine containers (decide and align); knip `ignoreDependencies` undocumented and no fixture for `no-circular`.
- Health and advisor: `auditSection` plain string, redundant-index name not asserted, no CLI control for the OFFSET 100 threshold; candidate generation (Hash/Merge Cond operator filter, nested-loop outer column marked equality, covered ignores sort direction, quadratic candidates, loop without braces, two plan walks, PG text helpers in `kit`); `baseline()` measurement unread, index name collisions, `readIndexKeys` real DB test, `winnerColumns` prefix check; hypothetical indexes left on the reserved connection after an error.
- Known gaps: schema names with a dot, type without btree opclass, comma in column name stats, `pg_stats` inheritance duplicates, probe and audit blocked by concurrent DDL, HOT update `stale_stats` blind spot: fix or record each as a documented limitation.

## Out of scope

- New features
- SARIF location and uri fixes (KZD-19)
- Plan gate change (KZD-17)

## Acceptance criteria

- [ ] Each listed minor is either fixed with a test that fails without the fix or marked in `docs/` as a documented limitation with the reason; the PR lists all of them.
- [ ] `khazad` bare and a usage error exit `2`, tested.
- [ ] `pnpm bench:run` 0 false alarm, 0 false keep unchanged; no new rule id.
- [ ] `rg -n sqlopt` returns only intentional occurrences (history, credits).
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- None.

## Touches

`apps/cli`, `packages/contract`, `modules/*`, `bench/`, `infra/`, `.github/workflows/ci.yml`.

## Risks and notes

- Scope creep: anything that changes findings belongs to a detection ticket.
- Split by area into several commits, one review per area.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
