# limit_from_input

`.limit()` or `.offset()` is taken from the request with no cap.

## Why it is a risk

`?limit=10000000` returns the whole table in one response, `?offset=50000000` makes PostgreSQL read and throw away fifty million rows first. Either is a cheap way to exhaust the database, the app's memory or the network, and to scrape a table that was meant to be paged.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line where the `select` chain starts. Fires only when the value visibly comes from a request (`req.query.limit`, `c.req.query("limit")`, `url.searchParams.get("size")`), followed through `Number`, `parseInt`, `+`, `??` and `const` in scope.

## How to fix

Clamp the value, or parse it with a schema that bounds it:

```ts
const size = Math.min(Number(c.req.query("limit")) || 20, 100);

db.select().from(orders).orderBy(orders.id).limit(size);

const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(c.req.query());
```

For deep pages, prefer keyset pagination (`where(gt(orders.id, cursor))`) to an offset.

## PostgreSQL versions

13 to 19: not version dependent.

## Threshold

Any other call between the request and `.limit()` (`Math.min`, a schema parse) ends the chain and silences the rule; a function parameter is not a request.

## Sources

- https://orm.drizzle.team/docs/select#limit--offset
- https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html
- https://cwe.mitre.org/data/definitions/770.html
