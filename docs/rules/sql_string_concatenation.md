# sql_string_concatenation

A SQL statement is built as a string from a variable, by `+` or an untagged template.

## Why it is a risk

The string carries the value inside the SQL text: wherever it is run later (`sql.raw`, `execute`, another client), the value is code. The concatenation is often far from the call that runs it, which hides it from review.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line where the string is built; not repeated when the same expression is the argument of a reported `sql.raw` or `execute`.

## How to fix

Build the statement with the `sql` tag or the query builder, never as a string:

```ts
const rows = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
```

## PostgreSQL versions

13 to 19: not version dependent, the SQL text is built before it reaches the server.

## Threshold

Fires on an untagged template or the outer `+` of a chain, not static, outside a tagged template, whose literal text has a SQL shape: `select <columns> from <name>`, `insert into`, `update <name> set <column> =`, `delete from`, `where <column> <operator>`, `order by`. Messages (`user ${id} not found`, `select an option from ...`) stay silent.

## Sources

- https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
- https://cwe.mitre.org/data/definitions/89.html
