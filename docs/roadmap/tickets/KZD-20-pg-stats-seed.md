# KZD-20 Realistic seed generated from pg_stats

Epic E8 Coverage. Size M. Phase 2.

## Why

Planted fixtures are synthetic; a developer's local database is often tiny, so plans and findings differ from production. Research P2: generate data from `pg_stats` (distinct counts, most common values, null fraction, correlation) with a pinned seed so the planner sees realistic skew.

## Scope

- `khazad seed --from-stats <file|current db> [--scale N] [--seed S]`: deterministic generator (drizzle-seed extended or own, version pinned) producing data matching stats of a snapshot, loaded into a throwaway or local database inside the guard rules.
- Stats snapshot export (`khazad stats --snapshot`) so production statistics can be copied as numbers only, never rows.
- Reproducibility: same seed, same data, same plans.

## Out of scope

- Copying production data
- Referential data across many tables beyond FK order

## Acceptance criteria

- [ ] Test: seeding twice with one seed gives identical table hashes.
- [ ] Test: generated column distinct count and null fraction within a stated tolerance of the snapshot.
- [ ] A bench defect that only triggers at the seeded scale passes; `pnpm bench:run` 0 false alarm, 0 false keep.
- [ ] The snapshot file contains no row values beyond MCV values flagged as such (test; privacy note in `SECURITY.md`).
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-01: config for seed size and sources

## Touches

new `modules/seed`, `packages/pg` (stats reader reuse), `apps/cli`, `bench/`.

## Risks and notes

- MCV values may be personal data: make exporting them opt-in.
- ANALYZE sampling above 30k rows is random: tests assert on tolerance bands, never exact stats.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
