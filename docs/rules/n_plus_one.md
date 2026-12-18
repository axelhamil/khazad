# n_plus_one

The same statement ran many times with different parameters: batch it with inArray, a join or relations.

## Why it is slow

One query per row of a list multiplies the network round trips and the planning cost. Each is fast alone, the sum is slow.

## Reading it in the plan

Only seen on a Drizzle `--run` snippet: `drizzle` and `investigate` group the captured statements, a group with more than one call fires. The finding carries `calls`.

## Fix with Drizzle

Fetch all rows at once:

```ts
await db.select().from(orders).where(inArray(orders.userId, userIds));
```

or join, or use the relational API (`db.query.users.findMany({ with: { orders: true } })`).

A write run row by row becomes one statement: `db.insert(orders).values(rows)`, in chunks under 65,535 parameters (rows x columns).

## PostgreSQL versions

13 to 19: not version dependent.

## Threshold

Fires when one statement shape runs more than once in the snippet. No numeric threshold.

## Sources

- https://orm.drizzle.team/docs/operators
- https://orm.drizzle.team/docs/rqb
- https://www.postgresql.org/docs/current/populate.html
- https://www.postgresql.org/docs/current/sql-prepare.html
