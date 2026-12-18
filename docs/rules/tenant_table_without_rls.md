# tenant_table_without_rls

A table carries a tenant column and row level security is off: nothing in the database keeps one tenant from another's rows.

## Why it is a risk

Without RLS, tenant isolation rests on every query of the app remembering its tenant filter. One forgotten `where` (`tenant_predicate_missing`) or one hand written report reads every tenant. A policy on the tenant column turns that mistake into an empty result.

## Reading it in the audit

Listed under Security by `khazad audit --security --tenant-column C` (or `tenantColumns` in `khazad.config.ts`); one finding per table (`schema.table`) with its tenant columns, and the count of policies written but not enforced when there are some. Scope `schema`. Without a tenant column the rule is listed as not checked.

## How to fix

Enable RLS and isolate on the tenant column:

```sql
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON projects
  USING (tenant_id = current_setting('app.tenant_id')::int)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::int);
```

In Drizzle, declare the policy with `pgPolicy` in the table's third argument (which enables RLS) and generate the migration with drizzle-kit.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires on ordinary and partitioned tables (not partitions) of user schemas with `relrowsecurity` off and a column matched by a tenant entry (`col`, `table.col` or `schema.table.col`).

## Sources

- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://orm.drizzle.team/docs/rls
- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
