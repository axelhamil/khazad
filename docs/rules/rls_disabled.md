# rls_disabled

A migration turns row level security off a table, or stops forcing it on the table owner.

## Why it is a risk

`DISABLE ROW LEVEL SECURITY` makes the policies of the table inert: every role that can read it sees every row again, every tenant's included. `NO FORCE ROW LEVEL SECURITY` does the same for the table owner, often the role the app connects as. drizzle-kit writes the first one when `.enableRLS()` leaves a `pgTable`, a change that reads like a refactor in review.

## Reading it in the audit

Listed under findings by `khazad migrations lint`, with the migration `file:line` of the `ALTER TABLE`; the node is the table.

## How to fix

Keep RLS on the table in the Drizzle schema (`pgTable(...).enableRLS()`, or a `pgPolicy` on it, which enables it), then regenerate the migration. If the table must really be readable by all, say so with a policy rather than by turning RLS off:

```sql
ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "documents" FORCE ROW LEVEL SECURITY;
```

## PostgreSQL versions

13 to 19: same syntax and meaning.

## Threshold

Any `ALTER TABLE ... DISABLE ROW LEVEL SECURITY` or `NO FORCE ROW LEVEL SECURITY`, on any table, created earlier or in the same file.

## Sources

- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://www.postgresql.org/docs/current/sql-altertable.html
- https://orm.drizzle.team/docs/rls
