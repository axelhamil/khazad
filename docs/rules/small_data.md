# small_data

The table is too small for the plan to mean anything: seed a realistic volume first.

## Why it is slow

On a few pages a sequential scan beats any index, and the planner is right to choose it. A plan read on that data tells nothing about production.

## Reading it in the plan

A table finding with the planner's `rows` and `pages`. Index and join findings on such a table are not conclusive.

## Fix with Drizzle

Seed production-like volumes and distributions in a `--setup` file, then ANALYZE. Do not add an index because a tiny table scans sequentially.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires when the table has under 10000 rows or under 500 pages (`SMALL_MAX_ROWS`, `SMALL_MAX_PAGES`).

## Sources

- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/planner-stats.html
- https://www.postgresql.org/docs/current/sql-analyze.html
