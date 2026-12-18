# estimate_off

The planner's row estimate is off by 10x or more: stale statistics, skew or correlated columns.

## Why it is slow

The planner picks join order, join method and scan type from estimated row counts. A wrong estimate makes it pick a plan that is cheap for the wrong numbers.

## Reading it in the plan

Compare `rows=` (estimate) with `actual rows=` on one node. The finding carries `estimated_rows`, `actual_rows` and `factor`. Pass-through nodes (Limit, Sort, Hash, Gather...) are skipped: the error is blamed on the node that produced it.

## Fix with Drizzle

Run `ANALYZE` first (see `stale_stats`). For skew or correlated columns add extended statistics, written as SQL in a migration, since drizzle-kit does not generate them:

```sql
CREATE STATISTICS orders_tenant_status (dependencies, mcv) ON tenant_id, status FROM orders;
ANALYZE orders;
```

For one skewed column raise its target: `ALTER TABLE orders ALTER COLUMN status SET STATISTICS 1000`.

## PostgreSQL versions

13 to 19: `CREATE STATISTICS` kinds `ndistinct` and `dependencies` since 10, `mcv` since 12, expressions since 14.

## Threshold

Fires when estimated and actual rows (x loops) differ by a factor of 10 either way and by at least 100 rows (`ESTIMATE_ERROR_FACTOR`, `ESTIMATE_MIN_ROW_GAP`). An overestimate on a node a `Limit` stopped early is skipped: the Limit returned the rows it planned and every node between streams (a join's outer side, Gather, Append, Result...), so the rows it never read are no misestimate. Underestimates, nodes under a Sort, Hash or aggregate, and a Limit that ran out of rows still fire.

## Sources

- https://www.postgresql.org/docs/current/planner-stats.html
- https://www.postgresql.org/docs/current/sql-createstatistics.html
- https://www.postgresql.org/docs/current/planner-stats-details.html
