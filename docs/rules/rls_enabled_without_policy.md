# rls_enabled_without_policy

Row level security is on for a table that has no policy: every role but its owner and BYPASSRLS roles sees no row.

## Why it is a risk

With RLS on and no policy, PostgreSQL applies a default deny. If the app still works, it reads the table as its owner or a BYPASSRLS role, so RLS protects nothing; if it does not, a policy was dropped or never shipped. Either way the code and the catalog disagree.

## Reading it in the audit

Listed under Security by `khazad audit --security`; one finding per table (`schema.table`), on every user table, a tenant column or not. Scope `schema`.

## How to fix

Write the policy the table was meant to have, or turn RLS off when deny all is not the intent:

```sql
CREATE POLICY tenant_isolation ON notes USING (tenant_id = current_setting('app.tenant_id')::int);
```

In Drizzle, a `pgPolicy` in the table's third argument; `.enableRLS()` alone gives exactly this finding.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires on ordinary and partitioned tables of user schemas, not members of an extension, with `relrowsecurity` on and no row in `pg_policy`.

## Sources

- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://orm.drizzle.team/docs/rls
