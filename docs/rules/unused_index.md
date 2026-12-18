# unused_index

A non-unique index no scan has used since the statistics were last reset: drop candidate, not a verdict.

## Why it is slow

Every write to the table also maintains the index, and it takes disk and cache. An index nothing reads is pure write cost.

## Reading it in the plan

Not a plan node: a schema finding on an index. It carries `size` and `counters_age_seconds`, how long `idx_scan` has been counting; a short window proves nothing. A replica may use the index, its counters are its own.

## Fix with Drizzle

Remove the `index("name").on(...)` line from the table, then `drizzle-kit generate` writes the `DROP INDEX`. Never proposed for a primary key, a unique index or an index backing a constraint.

```ts
export const events = pgTable("events", { kind: text() }, (table) => [
	// index("events_kind_idx").on(table.kind),
]);
```

## PostgreSQL versions

13 to 19: `idx_scan` counts since the last `pg_stat_reset()` (or server start); 15 and later keep the counters in shared memory.

## Threshold

Fires when `idx_scan = 0`, the index is not unique, not a primary key and backs no constraint (`pg_constraint.conindid`). The counter window is printed with the finding.

## Sources

- https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ALL-INDEXES-VIEW
- https://orm.drizzle.team/docs/indexes-constraints
- https://www.postgresql.org/docs/current/sql-dropindex.html
