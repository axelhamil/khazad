# execute_dynamic_string

`execute()` receives a string built from a variable, run as SQL text.

## Why it is a risk

`db.execute()` also accepts a plain string and runs it as is. A template literal without the `sql` tag, or a `+` concatenation, pastes the value into the SQL text: `' or 1=1 --` reads every row, a `;` runs a second statement on drivers that allow it.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line of the `execute(...)` call; `--sarif` turns it into a code scanning result. Any `.execute(` is read, whatever the client: a built string there is SQL.

## How to fix

Tag the template, the values become parameters:

```ts
await db.execute(sql`select id, total from orders where status = ${status}`);
```

## PostgreSQL versions

13 to 19: not version dependent, the SQL text is built before it reaches the server.

## Threshold

Fires when the first argument is an untagged template or a `+` concatenation that is not static (see `sql_raw_dynamic`). `execute()` with no argument, a placeholder object, a `sql` template or a literal is silent.

## Sources

- https://orm.drizzle.team/docs/sql
- https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
- https://cwe.mitre.org/data/definitions/89.html
