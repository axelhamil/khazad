# KZD-39 Index advisor: the equality, sort, range order

Epic E8 Coverage. Size M. Phase 7.

## Why

The widest candidate of `advise-index` put the range column before the sort column only. For `tenant_id = $1 AND amount > $2 ORDER BY created_at DESC LIMIT 20` the index that returns the first rows already in order, `(tenant_id, created_at DESC, amount)`, was never tried.

- PostgreSQL: with `ORDER BY` and `LIMIT n`, an explicit sort processes all the data, an index matching the `ORDER BY` returns the first n rows directly ([indexes and ORDER BY](https://www.postgresql.org/docs/18/indexes-ordering.html)). A condition on a column right of the first inequality is still checked in the index, so it saves heap visits ([multicolumn indexes](https://www.postgresql.org/docs/18/indexes-multicolumn.html)).
- [The ESR rule (equality, sort, range) applied to PostgreSQL](https://dev.to/yugabyte/esr-equality-sort-range-rule-for-yugabytedb-indexes-fi4): sort before range in general, range first when it is more selective than the `LIMIT`. Neither order always wins, so both are measured.

## Scope

- One more candidate per table, next to the existing ones: equality columns, then the sort columns in `ORDER BY` order with their directions, then the range columns, cut at `--max-columns`. A column that is both sorted and compared by a range counts as a sort column there.
- Same screening, same `--top` cap, same verdict: the measure decides between range first and sort first.
- The `sql-optimizer` prompt states the same order rule as the tool.

## Out of scope

- `NULLS FIRST` / `NULLS LAST` that differ from the default of the direction, and a sort an existing index already serves: see the known limitations.

## Acceptance criteria

- [x] Reproduced first: planted defect `advisor-sorted-range` failed before the change (winner `(created_at)`), with 3,847 buffers for the query, 139 with the best index tried, `(tenant_id, created_at DESC)`, and 23 with `(tenant_id, created_at DESC, amount)`, the winner now.
- [x] Control `advisor-selective-range`: an amount kept by 0.2 % of the tenant, range first still wins, 17 buffers against 42 for sort first.
- [x] Unit tests first: both orders, `ORDER BY` order and directions, a column both sorted and ranged, the `--max-columns` cut.
- [x] `pnpm bench:run`: `detected 53/53, falseAlarms 0, falseKeeps 0`.

## Depends on

None.

## Touches

`modules/index-advisor/src/domain/candidates.ts`, `bench/defects.ts`, `fixtures/eval/`, `tools/agents/sql-optimizer/prompt.md`, `docs/`.
