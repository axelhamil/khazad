# sort_spills_to_disk

A Sort did not fit in work_mem and spilled to disk: an index in the ORDER BY order, fewer columns, or a higher work_mem for this query.

## Why it is slow

An in-memory sort stays within `work_mem`. A larger sort writes temporary files and merges them, which costs disk I/O and time.

## Reading it in the plan

Node `Sort` with `Sort Method: external merge  Disk: <n>kB` (an in-memory sort says `quicksort Memory:`). The finding carries `space_kb`. `Temp Written Blocks` in BUFFERS confirms it.

## Fix with Drizzle

Remove the sort with an index in the `ORDER BY` order, `LIMIT` ready:

```ts
index("events_tenant_created_idx").on(table.tenantId, table.createdAt.desc())
```

Otherwise select fewer columns (the sort carries the whole row) or raise the memory for this transaction only: `SET LOCAL work_mem = '64MB'`. Never raise it globally from one query.

## PostgreSQL versions

13 to 19: from 13 an Incremental Sort sorts groups when the input is already sorted on leading keys, which spills less. Sort memory is `work_mem` for every version.

## Threshold

Fires on any sort that reports disk as its space type or a Sort Method starting with `external`. No numeric threshold.

## Sources

- https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-WORK-MEM
- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/release-13.html
