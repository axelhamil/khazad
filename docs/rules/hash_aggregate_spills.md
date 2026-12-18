# hash_aggregate_spills

A hashed GROUP BY or DISTINCT did not fit in work_mem and wrote partitions to disk: fewer groups, or a higher work_mem for this query.

## Why it is slow

A hash aggregate keeps one entry per group in memory. Since PostgreSQL 13 it spills the overflow to temporary files and processes them in further passes, which costs disk I/O.

## Reading it in the plan

Node `Aggregate` with `Strategy: Hashed` and `Disk Usage` above zero (kB); `HashAgg Batches` counts the passes, `Planned Partitions` the first split. The finding carries `disk_kb` and `batches`. Idea taken from pev2 spill highlighting (dalibo/pev2, PostgreSQL license), reimplemented here.

## Fix with Drizzle

Filter before grouping, group on fewer columns, or raise `work_mem` for this query only, in a transaction:

```ts
await db.transaction(async (tx) => {
	await tx.execute(sql`SET LOCAL work_mem = '64MB'`);
	return tx.select({ userId: orders.userId, n: count() }).from(orders).groupBy(orders.userId);
});
```

## PostgreSQL versions

13 to 19: hash aggregates spill to disk since 13 (`Disk Usage`, `HashAgg Batches` in EXPLAIN); before 13 they ignored work_mem.

## Threshold

Fires when a hashed aggregate wrote at least 1000 kB to disk (`HASH_AGG_MIN_DISK_KB`). It is a size, deterministic for the same data and work_mem.

## Sources

- https://www.postgresql.org/docs/current/runtime-config-resource.html
- https://www.postgresql.org/docs/13/release-13.html
- https://github.com/dalibo/pev2
