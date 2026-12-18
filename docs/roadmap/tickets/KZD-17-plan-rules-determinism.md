# KZD-17 Plan rules: buffers-based gate, pev2-inspired rules, documented thresholds

Epic E8 Coverage. Size M. Phase 2.

## Why

P0 ruling: node rules are gated by a node being at least 1 % of execution time, a timing-dependent gate that can flip near the threshold, so determinism is not structural (P0 progress, Task 7). Research P1 also lists pev2 ideas for estimation, spills, filters and loops.

## Scope

- Replace the 1 % time gate by a buffers-based gate (share of total buffers or rows), reproducible across runs.
- New rules inspired by pev2 (reimplemented from the idea, credited): decide the set in the plan from the report, each with documented threshold and rationale.
- Thresholds in one table, overridable from the config (KZD-01) only if the ticket plan justifies it.
- Update fiches for changed rules.

## Out of scope

- Cost based rules that depend on planner constants
- Machine specific tuning

## Acceptance criteria

- [x] `bench/run.test.ts` compares two runs of every defect: identical rule ids, with the time-noisy exclusion list shrunk (node rules no longer listed noisy).
- [x] One planted defect and one control per new rule; `pnpm bench:run` 0 false alarm, 0 false keep.
- [x] `pnpm check:rules` passes; thresholds table appears in a fiche or in `docs/rules/thresholds.md`.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-04: fiches for changed and new rules

## Touches

`modules/measure/domain`, `packages/contract` (ids), `bench/`, `docs/rules/`.

## Risks and notes

- Changing a gate changes which findings exist: baselines recorded before it become stale; land before users build baselines, note it in the changelog.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
