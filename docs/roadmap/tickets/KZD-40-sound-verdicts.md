# KZD-40 Sound verdicts: spills, slowdowns, tiny counts, real generic plans, real values

Epic E8 Coverage. Size L. Phase 7.

## Why

A verdict read shared buffers only. A rewrite that spilled to disk or took 60 % more time was a `keep`, 3 more blocks on a one row lookup were a regression, a good index was rejected for a generic plan PostgreSQL never picks, and the values measured could be ones no row holds.

## Scope

- `compare`, `verify`, `advise-index`: one judge of what is worse (buffers, temp blocks, time), for reads and writes.
- `generic_plan` and `generic_plan_worse`: only when the server switches to that plan; `verify` compares it with the baseline's own generic plan.
- Scenarios: `rare`, several params of a table from one real row, a range with two bounds that holds rows.
- "Cold" meant first run in the texts: it says first run now. The JSON field `cold` and the scenario `cold` (last most common value) keep their name.

## Out of scope

- `same_rows` and the capture of the rows a write changes.
- Dropping the caches for a real cold run.

## Findings

Each one was a failing planted defect before the fix.

| Finding | Reproduced | Defect, control |
| --- | --- | --- |
| A candidate that spills is kept | yes | `verify-spill`, `verify-same-spill` |
| A slower candidate is kept | yes | `verify-slower` (1.6 times), `verify-quadratic`, `verify-slightly-slower` (1.16 times) |
| A few more blocks are a regression | yes | `verify-growth` (6 blocks), `verify-few-more-blocks` (3 blocks) |
| A generic plan never picked rejects a good index and fires a finding | yes | `verify-generic-switch`, `verify-generic-never-picked`, `generic-plan-never-picked` |
| A regression on a value outside the most common ones is missed | yes | `verify-rare-regression` |
| Params picked apart match no row | yes | `verify-real-combination` |
| `SELECT 1/0` prints "current transaction is aborted" | no: fixed by KZD-38, a test now holds it | `exit-codes.test.ts` |

## Methods

| Need | Method | Source | Kind |
| --- | --- | --- | --- |
| Reject a spill | temp blocks appear or grow by more than 10 % | [RegreSQL](https://github.com/boringSQL/regresql), `IsSpillRegression` | established |
| Tell slower from noise | every run of one side beyond every run of the other | [Mann-Whitney U](https://en.wikipedia.org/wiki/Mann%E2%80%93Whitney_U_test), its extreme outcome | established |
| Keep a load spike out | both sides repeated in turn, the two rounds must agree | [Abedi and Brecht, ICPE 2017](https://doi.org/10.1145/3030207.3030229) | established |
| 30 %, 1 ms, 4 blocks | thresholds | none found | ours, a defect and a control around each |
| Know the plan the server picks | 5 executions, then the sixth plan under `plan_cache_mode = auto` | [sql-prepare](https://www.postgresql.org/docs/current/sql-prepare.html), [plancache.c](https://github.com/postgres/postgres/blob/master/src/backend/utils/cache/plancache.c) | established |
| A value that is rare | a bound of `histogram_bounds`, which leaves out `most_common_vals` | [pg_stats](https://www.postgresql.org/docs/current/view-pg-stats.html) | established |
| Values that exist together | one real row of the table | none found | ours, `verify-real-combination` |

## Acceptance criteria

- [x] Tests first: each finding failed before its fix.
- [x] The same statement, settings and plan are never rejected or kept on time (`compare-identical`); a setting that makes the same plan faster still is (`compare-setting-faster`).
- [x] The choice of the generic plan is read on every PostgreSQL version of the test matrix.
- [x] `pnpm bench:run`: 0 false alarm, 0 false keep. `pnpm eval:real` unchanged.
- [x] CLI help, MCP, agent prompts, contract, README, thresholds, fiches, known limitations and `AGENTS.md` files updated.

## Depends on

- KZD-38: the rules apply to writes, in the same files.

## Touches

`modules/measure`, `modules/index-advisor`, `packages/contract`, `apps/mcp`, `tools/agents`, `bench`, `fixtures`, `docs`.
