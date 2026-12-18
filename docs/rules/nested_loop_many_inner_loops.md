# nested_loop_many_inner_loops

The inner side of a Nested Loop runs thousands of times: the outer estimate is wrong or the join lacks an index or a hash join.

## Why it is slow

A nested loop runs its inner side once per outer row. With many outer rows even a fast inner lookup adds up, and a slow one multiplies.

## Reading it in the plan

Node with `Parent Relationship: Inner` under a `Nested Loop` and `loops=` in the thousands. The finding carries `loops` and the node time. Check whether the outer `rows=` estimate was far below its actual rows (`estimate_off`).

## Fix with Drizzle

Index the join key on the inner table so each loop is one index probe:

```ts
(table) => [index("order_items_order_id_idx").on(table.orderId)]
```

If the outer side is large by design, a hash join is better: fix the estimate with `ANALYZE` or extended statistics rather than forcing the join method.

## PostgreSQL versions

14 to 19: a `Memoize` node can cache inner results under a nested loop (see `memoize_low_hit_ratio`). 13: no Memoize.

## Threshold

Fires when an inner side node reports more than 1000 loops (`NESTED_LOOP_MAX_INNER_LOOPS`).

## Sources

- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/runtime-config-query.html
- https://orm.drizzle.team/docs/indexes-constraints
