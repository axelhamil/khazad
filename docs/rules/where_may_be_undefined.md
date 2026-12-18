# where_may_be_undefined

`.where()` receives a filter that can be `undefined`: the statement then runs with no `WHERE` at all.

## Why it is a risk

Drizzle's `and()` and `or()` drop their `undefined` arguments and return `undefined` when none is left; `.where(undefined)` builds no `WHERE` clause. A list of optional filters (`status ? eq(...) : undefined`) with no filter set therefore reads, updates or deletes every row: a tenant sees every tenant, an admin bulk action hits the whole table. Nothing fails, the query is valid.

Read in the installed source, drizzle-orm 0.45.1 and 0.45.4 (`sql/expressions/conditions.js`, `pg-core/dialect.js`): `and(...c)` filters `c !== undefined`, returns `undefined` for an empty list, the condition itself for one, `(a and b)` otherwise, `or()` the same with `or`; `buildSelectQuery`, `buildUpdateQuery` and `buildDeleteQuery` write `where ${where}` only when `where` is truthy. The planted fixture proves it in run mode: the select comes back with no `where` and every seeded row.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line where the `select`, `update` or `delete` chain starts. Fires when the `.where()` argument is `undefined`, a ternary with an `undefined` branch, `x && cond`, a drizzle `and()`/`or()` whose every argument can be `undefined` (a spread list can be empty), or a `const` in scope holding one of these.

## How to fix

Reject an empty filter set before the query, or keep one condition that is always present (the tenant):

```ts
const condition = and(
	status ? eq(orders.status, status) : undefined,
	userId ? eq(orders.userId, userId) : undefined,
);

if (!condition) throw new Error("at least one filter is required");

return db.select().from(orders).where(condition);

db.select().from(orders).where(and(eq(orders.tenantId, tenantId), status ? eq(orders.status, status) : undefined));
```

## PostgreSQL versions

13 to 19: not version dependent, the clause is dropped before the SQL reaches the server.

## Threshold

Fires on the shapes above; silent when an argument of `and()`/`or()` is always defined, when a `??` or `||` fallback is defined, and when an earlier `if (!x)`, `if (x === undefined)` or `if (x == null)` in the same or an enclosing block throws or returns.

## Sources

- https://orm.drizzle.team/docs/operators#and
- https://github.com/drizzle-team/drizzle-orm/blob/main/drizzle-orm/src/sql/expressions/conditions.ts
- https://cwe.mitre.org/data/definitions/863.html
