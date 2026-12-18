# rls_policy_tenant_drift

A tenant table has RLS and policies, but a permissive policy does not isolate the tenant: the policies do not isolate tenants.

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

Fires on a table with a tenant column, `relrowsecurity` on and at least one policy, when one of its permissive policies does not isolate the tenant and no restrictive policy that does covers the same command (`ALL` covers every command). Permissive policies are OR'ed, so a single `USING (true)` next to the tenant policy opens every tenant. A policy isolates the tenant when it depends (`pg_depend`) on a tenant column of its own table, or on one of another table while also reading a column of its own table (a subquery on the row's parent); a subquery on another table's tenant column that never reads the row is not tied to it. The finding names the policies that open. A policy that reaches the tenant only through a function is not seen and fires; the roles a policy applies to are not read.

## Sources

- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://www.postgresql.org/docs/current/sql-createpolicy.html
- https://www.postgresql.org/docs/current/catalog-pg-depend.html
