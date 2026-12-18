# planning_exceeds_execution

Planning takes longer than execution: too many partitions, joins or indexes, or a prepared statement is needed.

## Why it is slow

The planner explores join orders and paths; more tables, partitions and indexes multiply the work. For a fast query the plan search can dominate.

## Reading it in the plan

The `Planning Time` line above `Execution Time`. The finding carries `planning_ms` and `execution_ms`. Pruning partitions at plan time lowers it.

## Fix with Drizzle

Cut the plan search: query the partition key so pruning works, drop unused indexes (`khazad audit`), join fewer tables. Reuse plans with a prepared statement (the driver's prepared mode) when the same shape repeats.

## PostgreSQL versions

13 to 19: same behavior. 17 and later: `EXPLAIN (MEMORY)` reports the planner's memory use.

## Threshold

Fires when planning time is at least 1 ms and above the execution time (`PLANNING_MIN_MS`).

## Sources

- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/ddl-partitioning.html#DDL-PARTITION-PRUNING
- https://www.postgresql.org/docs/current/release-17.html
