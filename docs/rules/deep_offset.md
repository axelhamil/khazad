# deep_offset

An OFFSET reads then throws away thousands of rows: use keyset pagination.

## Why it is slow

`OFFSET n` produces the first n rows and discards them before returning the page. The cost grows linearly with the page number.

## Reading it in the plan

Node `Limit` whose child returns far more rows than the Limit keeps. The finding carries `skipped_rows` and `returned_rows`.

## Fix with Drizzle

Paginate with a cursor on a unique ordered key and an index in that order:

```ts
db.select().from(events)
	.where(or(lt(events.createdAt, lastAt), and(eq(events.createdAt, lastAt), lt(events.id, lastId))))
	.orderBy(desc(events.createdAt), desc(events.id))
	.limit(50)
```

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires when a Limit's child reads at least 1000 rows more than the Limit returns (`DEEP_OFFSET_MIN_SKIPPED`).

## Sources

- https://www.postgresql.org/docs/current/queries-limit.html
- https://orm.drizzle.team/docs/guides/cursor-based-pagination
- https://www.postgresql.org/docs/current/indexes-ordering.html
