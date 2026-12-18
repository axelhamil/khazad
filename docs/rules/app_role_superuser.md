# app_role_superuser

The role the application connects as is a superuser: no privilege, policy or grant applies to it.

## Why it is a risk

A superuser skips every permission check and every row level security policy, and can read files or run programs on the server (`COPY ... PROGRAM`). Any SQL injection in the app becomes a full takeover of the server.

## Reading it in the audit

Listed under Security by `khazad audit --security` when `--app-role` (or `security.appRole`) is given. The finding names the role; scope `environment`: an environment fact: local roles rarely match prod, check the prod role by hand.

`khazad migrations lint` flags a migration's `ALTER | CREATE ROLE | USER ... SUPERUSER` at its `file:line`, for any role: the node is the role.

## How to fix

Create a dedicated login role for the app, without `SUPERUSER`, and grant it only what the app needs:

```sql
CREATE ROLE app LOGIN NOSUPERUSER;
GRANT USAGE ON SCHEMA public TO app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app;
```

Run migrations (drizzle-kit) with another role that owns the tables.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires when `pg_roles.rolsuper` is true for the app role. Without an app role the rule is listed as not checked.

In a migration: `SUPERUSER` among the options of `ALTER ROLE`, `ALTER USER`, `CREATE ROLE` or `CREATE USER`.

## Sources

- https://www.postgresql.org/docs/current/role-attributes.html
- https://www.postgresql.org/docs/current/sql-copy.html
