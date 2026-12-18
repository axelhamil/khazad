# bloat

A table where dead tuples are a large share of its rows: autovacuum is not keeping up.

## Why it is slow

Dead rows keep their pages, so scans read more blocks than the live data needs and indexes point at dead entries.

## Reading it in the plan

Not a plan node: a schema finding on the table with `live`, `dead` and `dead_ratio`. Only a pointer: rewriting the table (`VACUUM FULL`, `pg_repack`) is out of khazad's scope.

## Fix with Drizzle

Not a schema line: tune autovacuum for the table in a migration written by hand, or find the long transaction that holds the cleanup back.

```sql
ALTER TABLE events SET (autovacuum_vacuum_scale_factor = 0.02);
```

## PostgreSQL versions

13 to 19: `pg_stat_user_tables.n_dead_tup`, an estimate refreshed by VACUUM and ANALYZE.

## Threshold

Fires when `n_dead_tup` is at least 1000 (`BLOAT_MIN_DEAD_TUPLES`) and more than 20 % of the rows (`DEAD_TUPLE_MAX_RATIO`).

## Sources

- https://www.postgresql.org/docs/current/routine-vacuuming.html
- https://www.postgresql.org/docs/current/runtime-config-autovacuum.html
- https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ALL-TABLES-VIEW
