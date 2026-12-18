# stale_stats

Table statistics are missing or out of date: ANALYZE the table before trusting the plan.

## Why it is slow

The planner reads row counts and value distributions from `pg_class` and `pg_stats`. After many changes, or before the first ANALYZE, those numbers describe another table and every estimate is wrong.

## Reading it in the plan

A table finding, not a plan node: it lists `rows` and `pages` known to the planner against `current_pages`, `live_rows` and `modified_since_analyze`. Without statistics it says so.

## Fix with Drizzle

Run `ANALYZE <table>` or pass `--analyze` to khazad. In the application, make sure autovacuum analyzes often enough:

```sql
ALTER TABLE events SET (autovacuum_analyze_scale_factor = 0.02);
```

An ANALYZE is a persistent write that rollback does not undo, and it hides this finding from later runs.

## PostgreSQL versions

13 to 19: autoanalyze fires after `autovacuum_analyze_threshold` + scale factor x rows changes (default 0.1). 15 and later: a session's own pending counters are flushed after its ANALYZE, so counters alone are not trusted here.

## Threshold

Fires when the table was never analyzed, or more than 10 % of its rows changed since ANALYZE and it grew by 10 % in pages, lost 10 % of its live rows, or was vacuumed since (`STALE_MOD_SHARE`). Misses are listed in `docs/known-limitations.md`.

## Sources

- https://www.postgresql.org/docs/current/routine-vacuuming.html#VACUUM-FOR-STATISTICS
- https://www.postgresql.org/docs/current/runtime-config-autovacuum.html
- https://www.postgresql.org/docs/current/monitoring-stats.html
