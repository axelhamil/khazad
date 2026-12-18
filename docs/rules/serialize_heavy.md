# serialize_heavy

Converting and sending rows costs more than 30 % of the time: select only the columns you use and paginate.

## Why it is slow

After the plan runs, every row is converted to the wire format. Wide `jsonb`, `text` or `bytea` values, and many rows, make that step expensive and fill the network.

## Reading it in the plan

`Serialization: time=... output=...kB` after the plan, only with EXPLAIN SERIALIZE. The finding carries `serialize_ms` and `execution_ms`.

## Fix with Drizzle

Select a subset of columns instead of the whole row:

```ts
db.select({ id: orders.id, status: orders.status }).from(orders).limit(50)
```

Leave large `jsonb` or `text` columns out of list queries and fetch them on the detail page.

## PostgreSQL versions

17 to 19: `EXPLAIN (SERIALIZE)` exists, so the rule can fire. 13 to 16: the option is absent and the rule never fires.

## Threshold

Fires when serialization time is above 30 % of the execution time (`SERIALIZE_MAX_SHARE`).

## Sources

- https://www.postgresql.org/docs/current/sql-explain.html
- https://www.postgresql.org/docs/current/release-17.html
- https://orm.drizzle.team/docs/select#partial-select
