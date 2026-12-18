# sql_identifier_dynamic

`sql.identifier()` receives a name that is not fixed in the code: the caller picks the table or column.

## Why it is a risk

`sql.identifier` quotes the name, so it is no injection on a fixed drizzle-orm, but the caller still chooses which table or column the role reads (`users`, `api_keys`). On drizzle-orm before 0.45.2 the quoting itself was broken (CVE-2026-39356): the name becomes SQL.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line of the `sql.identifier(...)` call; `--sarif` turns it into a code scanning result.

## How to fix

Map the input to an allowlist first:

```ts
const TABLES = { users: "users", orders: "orders" } as const;

sql`select count(*) from ${sql.identifier(TABLES[name])}`; // name: keyof typeof TABLES
```

## PostgreSQL versions

13 to 19: not version dependent, the SQL text is built before it reaches the server.

## Threshold

Same static test as `sql_raw_dynamic`: literals, same file constants, ternaries and lookups in same file constant tables are silent, anything else fires.

## Sources

- https://orm.drizzle.team/docs/sql
- https://github.com/advisories/GHSA-gpj5-g38j-94v9
- https://cwe.mitre.org/data/definitions/89.html
