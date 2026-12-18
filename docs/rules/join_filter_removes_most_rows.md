# join_filter_removes_most_rows

A join builds many row pairs then throws most of them away with a Join Filter: give the join an equality condition or an index.

## Why it is slow

A join with no equality condition (a range, an inequality, an expression the planner cannot hash or merge) is a nested loop that tests every pair. The pairs the Join Filter rejects are pure waste, and they grow with the product of both sides.

## Reading it in the plan

Join node (usually `Nested Loop`) with `Rows Removed by Join Filter` far above `Actual Rows`. The finding carries `removed` and `returned`, both multiplied by the loops. Idea borrowed from the row estimate and filter views of pev2 (dalibo/pev2, PostgreSQL license), reimplemented here.

## Fix with Drizzle

Rewrite the join on an equality and keep the range in the WHERE, or index the inner side on the join column:

```ts
db.select().from(events)
	.innerJoin(windows, and(eq(events.tenantId, windows.tenantId), lt(events.createdAt, windows.endsAt)))
```

Declare the index with `index().on(windows.tenantId, windows.endsAt)` in the schema.

## PostgreSQL versions

13 to 19: `Rows Removed by Join Filter` is reported on every version.

## Threshold

Fires when the join removes at least 1000 rows and more than 10 times the rows it returns, per loop count included (`JOIN_FILTER_MIN_REMOVED`, `JOIN_FILTER_FACTOR`). A count of rows and buffers, so it does not depend on timing.

## Sources

- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/planner-optimizer.html
- https://github.com/dalibo/pev2
