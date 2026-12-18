# index_filter_removes_most_rows

An index scan fetches many rows the Filter then discards: the discarded columns belong in the index.

## Why it is slow

The index finds candidate rows by its `Index Cond`, each costs a heap visit, then a `Filter` on columns the index does not hold drops most of them. The work is proportional to the rows fetched, not kept.

## Reading it in the plan

Node `Index Scan`, `Index Only Scan` or `Bitmap Heap Scan` with `Filter:` and `Rows Removed by Filter` far above `Actual Rows`. The finding carries `removed` and `returned`.

## Fix with Drizzle

Add the filtered columns to the index so they become an `Index Cond`, or make it partial when the filter is a constant predicate:

```ts
index("orders_tenant_status_idx").on(table.tenantId, table.status)
index("orders_open_idx").on(table.tenantId).where(sql`${table.status} = 'open'`)
```

## PostgreSQL versions

13 to 19: same behavior. 18 skip scan can make a wider index usable without its leading column.

## Threshold

Fires when `Rows Removed by Filter` x loops is at least 1000 and more than 10 times the rows returned (`INDEX_FILTER_MIN_REMOVED`, `INDEX_FILTER_FACTOR`).

## Sources

- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/indexes-partial.html
- https://orm.drizzle.team/docs/indexes-constraints
