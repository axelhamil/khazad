# KZD-25 N+1 by fingerprint and data scale

Epic E8 Coverage. Size M. Phase 3.

## Why

Split from the call-sites ticket (research P2, prosopite and n_plus_one_control): today `n_plus_one` groups repeats by statement in one run; the question that matters is whether the query count grows with data size. Measuring count at two data scales proves an N+1 and rules out a bounded loop.

## Scope

- Statement fingerprint grouping (normalized SQL, parameter shape) in run mode, with count and total time per group.
- Scale test: run the snippet at two seeded scales (KZD-20) and flag groups whose count scales with N (`n_plus_one_scaling`), versus constant counts (not flagged).
- Fix hint as the Drizzle relational or `inArray` form, with the call site (KZD-19).

## Out of scope

- Runtime tracing in production
- Dataloader style fixes

## Acceptance criteria

- [ ] Planted N+1 and a bounded-loop control (constant 3 queries) in `fixtures/eval/drizzle-app`; `pnpm bench:run` 0 false alarm, 0 false keep.
- [ ] Test: the same snippet at scale 10 and 100 yields counts 10 and 100 for the flagged group, constant for the control.
- [ ] New rule id has a fiche (`pnpm check:rules`); finding location asserted.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-04: new rule fiches and the check
- KZD-19: call sites to point at the loop
- KZD-20: scaled data to show the cost

## Touches

`modules/drizzle`, `modules/seed`, `packages/contract`, `bench/`, `docs/rules/`.

## Risks and notes

- Runs the snippet twice: cost and idempotency of the snippet; rolled back both times.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
