# like_unescaped_input

A drizzle `like`, `ilike`, `notLike` or `notIlike` pattern is built from input whose `%` and `_` are not escaped.

## Why it is a risk

The value is a parameter, so this is no SQL injection, but `%` and `_` in it are still wildcards: a search for `%` matches every row (data the screen meant to narrow), and a pattern starting with `%` cannot use a btree index, so each call scans the table. Input like `%a%b%c%...` makes the match itself slow.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line of the `like`/`ilike` call, imported from `drizzle-orm` (aliases followed).

## How to fix

Escape the input's backslash, `%` and `_` (PostgreSQL's default `LIKE` escape is the backslash), then add your own wildcards:

```ts
const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

db.select().from(users).where(ilike(users.name, `%${escapeLike(term)}%`));
```

## PostgreSQL versions

13 to 19: the backslash is the default `LIKE` escape in every supported version.

## Threshold

Fires when the pattern holds a part that is not static (see `sql_raw_dynamic`) and is not the result of a call whose name contains `escape`; a `const` in scope is followed.

## Sources

- https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-LIKE
- https://orm.drizzle.team/docs/operators#like
- https://cwe.mitre.org/data/definitions/155.html
