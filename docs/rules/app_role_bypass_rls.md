# app_role_bypass_rls

The app role has `BYPASSRLS`: every row level security policy is skipped for it.

## Why it is a risk

Tenant isolation written as policies protects nothing when the role that runs the queries bypasses them: one missing `WHERE tenant_id` leaks every tenant.

## Reading it in the audit

Listed under Security by `khazad audit --security` when an app role is given. Scope `environment`: an environment fact: local roles rarely match prod, check the prod role by hand.

`khazad migrations lint` flags a migration's `ALTER | CREATE ROLE | USER ... BYPASSRLS` at its `file:line`, for any role: the node is the role.

## How to fix

```sql
ALTER ROLE app NOBYPASSRLS;
```

Keep `BYPASSRLS` for admin and migration roles only.

## PostgreSQL versions

13 to 19: same behavior. A superuser bypasses RLS whatever this attribute says (see `app_role_superuser`).

## Threshold

Fires when `pg_roles.rolbypassrls` is true for the app role.

In a migration: `BYPASSRLS` among the options of `ALTER ROLE`, `ALTER USER`, `CREATE ROLE` or `CREATE USER`.

## Sources

- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://www.postgresql.org/docs/current/role-attributes.html
