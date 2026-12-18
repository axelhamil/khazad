# sql_raw_dynamic

`sql.raw()` receives text that is not fixed in the code: that text becomes SQL, unescaped.

## Why it is a risk

`sql.raw(x)` pastes `x` into the statement as SQL, never as a parameter. When `x` comes from a request (a sort key, a filter, a column list), the caller writes SQL: `id; drop table users` or `(select password from users limit 1)` runs with the app role.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line of the `sql.raw(...)` call, with the call as `code`; `--sarif` turns it into a code scanning result. The `sql` must be imported from `drizzle-orm` (aliases followed).

## How to fix

Send values as parameters through the `sql` tag, and pick keywords or columns from a fixed table:

```ts
const SORTS = { newest: "created_at desc", oldest: "created_at asc" } as const;

db.select().from(orders).orderBy(sql.raw(SORTS[sort])); // sort: keyof typeof SORTS
db.select().from(orders).where(sql`${orders.status} = ${status}`);
```

## PostgreSQL versions

13 to 19: not version dependent, the SQL text is built before it reaches the server.

## Threshold

Fires when the argument is not static: static is a string or number literal, a template or `+` of static parts, a ternary of static parts, a same file `const` with a static value, or a lookup in a same file `const` object or array of static values. Anything else (parameter, import, call) fires.

## Sources

- https://orm.drizzle.team/docs/sql#sqlraw
- https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
- https://cwe.mitre.org/data/definitions/89.html
