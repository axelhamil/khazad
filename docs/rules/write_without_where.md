# write_without_where

A Drizzle `update(table).set(...)` or `delete(table)` has no `.where()`: it writes every row of the table.

## Why it is a risk

Drizzle runs an update or a delete without a where as is: `db.delete(sessions)` empties the table, `db.update(orders).set({ status: "cancelled" })` cancels every order. Unlike some ORMs, no flag or exception guards a full table write, and the mistake is one missing line in review.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line of the `update` or `delete` call. The argument must be a table: an imported name, a namespace member (`schema.orders`) or a same file `const` built by `pgTable` (any `*Table` factory).

## How to fix

Add the where; when the whole table is really meant, say so in the code:

```ts
db.update(orders).set({ status: "cancelled" }).where(and(eq(orders.userId, userId), eq(orders.status, "pending")));

db.delete(sessions).where(sql`true`); // purge on purpose
```

## PostgreSQL versions

13 to 19: not version dependent.

## Threshold

Fires when no `.where()` follows the call in the same chain. Silent for a chain kept in a variable or assigned (a query built in steps), a `.$dynamic()` chain, an `update` with no `.set()` and a `delete` of a non table (`map.delete(key)`).

## Sources

- https://orm.drizzle.team/docs/update
- https://orm.drizzle.team/docs/delete
- https://cwe.mitre.org/data/definitions/863.html
