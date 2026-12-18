# rls_policy_tenant_drift

A tenant table has RLS and policies, but no policy reads a tenant column: the policies do not isolate tenants.

## Why it is a risk

The policies of a tenant table are meant to keep each tenant to its rows. A policy on another column (an owner, a status, `true`) lets a user read or write the rows of every tenant that match it, while RLS looks enabled. It happens when the tenant column is renamed or the policy is copied from another table.

## Reading it in the audit

Listed under Security by `khazad audit --security --tenant-column C` (or `tenantColumns` in `khazad.config.ts`); one finding per table (`schema.table`) with its tenant columns and the names of its policies. Scope `schema`. Without a tenant column the rule is listed as not checked.

## How to fix

Filter each policy on the tenant column, directly or through a parent that carries it:

```sql
ALTER POLICY own_rows ON invoices
  USING (tenant_id = current_setting('app.tenant_id')::int AND owner_id = current_setting('app.user_id')::int);
```

In Drizzle, edit the `using` and `withCheck` of the table's `pgPolicy` and generate the migration.

## PostgreSQL versions

13 to 19: same behavior; the columns a policy reads come from `pg_depend`, recorded since RLS exists.

## Threshold

Fires on a table with a tenant column, `relrowsecurity` on and at least one policy, when none of its policies depends (`pg_depend`) on a column matched by a tenant entry, of this table or any other (a subquery on a parent counts). A policy that reaches the tenant only through a function is not seen and fires.

## Sources

- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://www.postgresql.org/docs/current/sql-createpolicy.html
- https://www.postgresql.org/docs/current/catalog-pg-depend.html
