# trigger_time

Triggers take more than 10 % of the execution time: often a foreign key check without an index on the referencing column.

## Why it is slow

A write fires its triggers, and foreign key checks are triggers: each deleted or updated parent row looks up its referencing rows. Without an index on the referencing column each lookup scans the child table.

## Reading it in the plan

After the plan: `Trigger for constraint <name>: time=... calls=...`. The finding lists the trigger names and their share.

## Fix with Drizzle

Index the referencing column of the foreign key:

```ts
(table) => [index("order_items_order_id_idx").on(table.orderId)]
```

`khazad audit` lists every unindexed foreign key.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires when the total trigger time is above 10 % of the execution time (`TRIGGER_MAX_SHARE`) and at least 1 ms (`TRIGGER_MIN_MS`). The share is capped at 100 %: the trigger time comes from one run, the execution time is the median.

## Sources

- https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-FK
- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/sql-createtrigger.html
