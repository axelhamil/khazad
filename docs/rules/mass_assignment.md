# mass_assignment

`.values()` or `.set()` receives the request body, or a spread of it, with no schema parse in between.

## Why it is a risk

Drizzle writes every key of the object it gets that matches a column. When that object is the request body, the caller chooses the columns: `role: "admin"`, `ownerId` of another user, a `price`, an `id`. TypeScript types do not exist at run time, so `req.body as NewUser` does not drop anything.

## Reading it in the audit

Listed under Findings by `khazad security`, at the line where the `insert` or `update` chain starts. Fires only when the source is visibly a request: `req.body`, `request.body`, `.query`, `.params`, `await c.req.json()`, `await request.json()`, `formData()`, followed through `await`, `const` and destructuring in scope.

## How to fix

Parse the body with a schema that lists the writable columns, then write the parsed value:

```ts
import { createInsertSchema } from "drizzle-zod";

const newUser = createInsertSchema(users).pick({ email: true, name: true });

await db.insert(users).values(newUser.parse(await c.req.json()));
```

Picking the fields by hand works too: `.values({ email: body.email, name: body.name })`.

## PostgreSQL versions

13 to 19: not version dependent.

## Threshold

Any call between the request and the write (`schema.parse`, `v.parse`, a hand written validator, Hono's `c.req.valid("json")`) ends the chain and silences the rule; a function parameter is not a request. The check stays inside one file.

## Sources

- https://orm.drizzle.team/docs/zod
- https://cheatsheetseries.owasp.org/cheatsheets/Mass_Assignment_Cheat_Sheet.html
- https://cwe.mitre.org/data/definitions/915.html
