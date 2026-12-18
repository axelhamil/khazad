# n_plus_one_scaling

A statement ran more times as the data grew: the loop is proportional to the rows, not bounded, so fetch them in one query.

## Why it is slow

A query per row of a list adds one network round trip and one planning pass per row. A loop bounded by a constant costs the same on 10 or 10 million rows; one that follows the row count costs 10 000 times more on the large table, which a small development database never shows.

## Reading it in the plan

Not a plan finding: `drizzle --run --scale-setup small.sql --scale-setup large.sql` runs the snippet once per script, each rolled back, and counts every statement by its fingerprint (literals and case ignored, so one statement shape is one group). The finding carries `calls_scale_1`, `calls_scale_2`... in the order of the scripts, and the file and line of the loop (call site of the first call of the largest run). Scale scripts come from `khazad seed --from-stats snapshot.json --scale N --out FILE`.

## Fix with Drizzle

Fetch all rows at once:

```ts
await db.select().from(orders).where(inArray(orders.userId, userIds));
```

or join, or use the relational API (`db.query.users.findMany({ with: { orders: true } })`).

## PostgreSQL versions

13 to 19: not version dependent.

## Threshold

Fires when the count at the last scale is above 1 and above the count at the first scale. A count that stays equal (a bounded loop of 3 queries) never fires. The snippet must read its loop size from the data (a query over the seeded table), else both runs are alike and nothing can be shown.

## Sources

- https://orm.drizzle.team/docs/operators
- https://orm.drizzle.team/docs/rqb
- https://github.com/charkost/prosopite
- https://github.com/palkan/n_plus_one_control
