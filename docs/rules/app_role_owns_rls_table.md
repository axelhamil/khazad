# app_role_owns_rls_table

The app role owns a table with row level security enabled but not forced: its policies do not apply to the app.

## Why it is a risk

Table owners skip the RLS policies of their tables unless `FORCE ROW LEVEL SECURITY` is set. An app that runs migrations with its own role owns every table, so the policies written for it are never checked.

## Reading it in the audit

Listed under Security by `khazad audit --security` when an app role is given; one finding per table (`schema.table`). Ownership counts through role membership. Scope `environment`: who owns the tables depends on the role that ran the migrations.

## How to fix

Own the tables by a migration role and connect the app with another one, or force the policies on the owner too:

```sql
ALTER TABLE notes FORCE ROW LEVEL SECURITY;
```

In a Drizzle migration, add that statement after the table's `.enableRLS()`.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires on ordinary and partitioned tables with `relrowsecurity` on, `relforcerowsecurity` off, whose owner the app role has the privileges of (`pg_has_role(..., 'USAGE')`).

## Sources

- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://www.postgresql.org/docs/current/sql-altertable.html
- https://orm.drizzle.team/docs/rls
