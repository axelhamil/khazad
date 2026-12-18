# cte_materialized

A CTE is materialized: predicates are not pushed into it. Reference it once, or mark it NOT MATERIALIZED.

## Why it is slow

A materialized CTE is computed in full once, stored, then scanned. Filters and sorts of the outer query cannot reach inside it, so it may compute far more rows than needed.

## Reading it in the plan

Node `CTE Scan on <name>`. The finding names the CTE and its time. Compare the CTE's own rows with the rows the outer query keeps.

## Fix with Drizzle

Inline the subquery instead of a CTE when it is used once. Drizzle's `$with` emits a plain `WITH`; PostgreSQL 12 and later inline it when it is referenced once and has no side effect. For a CTE read twice, or a version before 12, write the clause with `sql` and `NOT MATERIALIZED`.

## PostgreSQL versions

12 to 19: a side effect free, non recursive CTE referenced once is inlined; `MATERIALIZED` and `NOT MATERIALIZED` control it. 11 and earlier: every CTE is materialized (outside the 13 to 19 range khazad supports).

## Threshold

Fires on every `CTE Scan` node that passes the node gate (at least 1 % of the plan buffers or rows, `NODE_MIN_SHARE`, see `docs/thresholds.md`). No other threshold.

## Sources

- https://www.postgresql.org/docs/current/queries-with.html
- https://www.postgresql.org/docs/current/release-12.html
- https://orm.drizzle.team/docs/select#with-clause
