# tenant_predicate_missing

A Drizzle query reads, updates or deletes rows of a tenant table and none of its conditions names a tenant column.

## Why it is a risk

On a multi-tenant table the tenant filter is the only thing between one customer and another's rows. A query that forgets it returns or changes every tenant's rows, and it is a performance bug too: it scans all tenants where an index on the tenant column would read one.

## Reading it in the audit

Listed under Findings by `khazad security --tenant-column C`, at the line where the query starts, with the query as `code`; `--sarif` turns it into a code scanning result. Tenant tables are the `pgTable` and `pgSchema(...).table` definitions of `--repo` with a column that `--tenant-column` (or `tenantColumns` in `khazad.config.ts`) names.

## How to fix

Filter on the tenant, on the table itself or on a joined parent:

```ts
db.select().from(tasks).where(and(eq(tasks.tenantId, tenantId), eq(tasks.id, id)));
db.query.tasks.findMany({ where: { tenantId } });
```

A query scoped to the signed-in user, on a table with a `user_id` column, is already narrower than a tenant and is not reported, nor a write on the row a query of the same table just read (that read is the one checked):

```ts
db.select().from(activityLogs).where(eq(activityLogs.userId, user.id));
const [invitation] = await db.select().from(invitations).where(and(eq(invitations.teamId, teamId), eq(invitations.id, id)));
await db.update(invitations).set({ status: "accepted" }).where(eq(invitations.id, invitation.id));
```

A query meant to cross tenants (an admin export, a migration job) says so in a comment on its line or above its statement:

```ts
// khazad-ignore tenant_predicate_missing: nightly export of every tenant
return db.select().from(projects);
```

## PostgreSQL versions

13 to 19: not version dependent, it reads the code. Row level security on the table (`tenant_table_without_rls`) is the net under a forgotten filter.

## Threshold

Fires on `from(T)`, `update(T)`, `delete(T)` chains and `db.query.T.findMany` or `findFirst` when T is a tenant table and no `where`, inner join condition or relational `where` scopes it on a tenant column (a joined parent's counts, a view is not a table). A condition scopes only when it is ANDed at the top: the condition itself or an argument of `and(...)`, never inside `or(...)`, `not(...)` or an outer join condition; it is an `eq` or `inArray` of a tenant column against a value that is not another table's column, a `sql` template naming the tenant column without `or`, `not`, `<>` or `!=`, or a relational `{ tenantId: value }` (also under `AND: [...]`). Not reported either: an `eq(T.userId, value)` ANDed in the `where` on T's own `user_id` column (a join on users, or another table's `user_id`, scopes nothing), and an `eq(T.column, row.field)` where `row` is bound from a query of the same table T. The rule reads the predicate, never where its value comes from. Skipped, never reported: a condition it cannot read (a variable, a spread, a helper call), a `$dynamic()` query or one stored then extended, a subquery (`.as()`, inside `inArray` or `exists`), raw `sql` statements and `db.$count`.

## Sources

- https://orm.drizzle.team/docs/select#filtering
- https://orm.drizzle.team/docs/rqb-v2#select-filters
- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
- https://cwe.mitre.org/data/definitions/863.html
