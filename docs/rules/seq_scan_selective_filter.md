# seq_scan_selective_filter

A Seq Scan reads many pages to keep a small share of rows: an index on the filter columns should serve it.

## Why it is slow

A sequential scan reads every page of the table and throws away the rows the filter rejects. The cost grows with table size, not with the number of rows wanted.

## Reading it in the plan

Node `Seq Scan on <table>` with `Filter:` and a large `Rows Removed by Filter` against a small `Actual Rows`. The finding carries `pages`, `filtered_pct`, `rows_per_loop`.

## Fix with Drizzle

Index the filter columns in the schema, equality columns first. With an `ORDER BY ... LIMIT`, put the sort columns before the range column so the first rows come out in order; keep the range first when it keeps few rows:

```ts
(table) => [index("orders_tenant_status_idx").on(table.tenantId, table.status)]
```

Generate the migration with drizzle-kit. `khazad advise-index` measures both orders.

## PostgreSQL versions

13 to 17: a multicolumn B-tree is useful when the leading column is constrained. 18: skip scan lets a multicolumn B-tree serve some queries that omit the leading column (few distinct values in it), so an existing index may now cover the filter.

## Threshold

Fires on a node of at least 1000 pages (shared hit + read) where more than 90 % of the rows are removed by the filter (`SEQ_SCAN_MIN_PAGES`, `SEQ_SCAN_MIN_FILTERED_SHARE`). Below 1000 pages (about 8 MB) a sequential scan is cheap and often the right plan.

## Sources

- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/indexes-ordering.html
- https://dev.to/yugabyte/esr-equality-sort-range-rule-for-yugabytedb-indexes-fi4
- https://www.postgresql.org/docs/current/release-18.html
- https://orm.drizzle.team/docs/indexes-constraints
