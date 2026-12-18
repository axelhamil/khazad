# KZD-08 khazad verify: deterministic checks on a proposed fix

Epic E4 Verification. Size L. Phase 2.

## Why

An index that wins on one parameter set can lose on another: hot and cold values, the largest tenant, the generic plan, and every index costs writes. BugHunter's validate step (gap 5) is partly deterministic; this ticket is that part, so the adversarial agent (KZD-26) starts from measured facts.

## Scope

- `khazad verify` takes a proposal (query, params set, candidate DDL or rewrite) and checks: same rows across hot, cold and largest-tenant parameters (from `pg_stats` most common values and the config tenant columns), generic versus custom plan, write cost of an index (insert and update buffers or WAL on the table, rolled back).
- Typed result per check (pass, fail, inconclusive) and an overall verdict, `--json` in the contract.
- Parameter sampling is deterministic (seeded, from catalog stats) and printed.

## Out of scope

- Adversarial agent (KZD-26)
- Seeding data (KZD-20)
- Production load tests

## Acceptance criteria

- [ ] Two new bench entries: a fix that wins on the hot parameter but loses on a cold one is rejected (control: a fix that holds everywhere is kept); `pnpm bench:run` 0 false alarm, 0 false keep.
- [ ] Test: the same verify run twice returns identical check results.
- [ ] Test: an index on a write-heavy table reports its write cost and the check `write_cost` is present in JSON.
- [ ] All work in a transaction that rolls back, covered by the guard tests.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-01: tenant columns and thresholds come from the config

## Touches

new `modules/verify` (or extension of `index-advisor`, decide in the plan), `packages/contract`, `bench/`, `apps/cli`.

## Risks and notes

- Skewed fixtures must beat thresholds by an order of magnitude (bench rule), or sampling noise flips the check.
- Sizing: this is the largest verification surface; if the plan finds it L+, split write cost out.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
