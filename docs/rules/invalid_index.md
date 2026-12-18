# invalid_index

An index left invalid by a failed `CREATE INDEX CONCURRENTLY`: it costs writes and serves no query.

## Why it is slow

The planner ignores an invalid index but every write still updates it, and a retry under the same name fails.

## Reading it in the plan

Not a plan node: a schema finding on the index, with its definition.

## Fix with Drizzle

Remove the index from the schema and generate the migration that drops it, then add it back and generate again so it is rebuilt:

```ts
index("orders_status_idx").on(table.status)
```

## PostgreSQL versions

13 to 19: `pg_index.indisvalid = false`.

## Threshold

Fires for every index with `indisvalid = false`.

## Sources

- https://www.postgresql.org/docs/current/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY
- https://www.postgresql.org/docs/current/catalog-pg-index.html
- https://orm.drizzle.team/docs/indexes-constraints
