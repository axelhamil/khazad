# public_default_privileges

Default privileges grant every new table or sequence to `PUBLIC`.

## Why it is a risk

An `ALTER DEFAULT PRIVILEGES ... TO PUBLIC` opens each table the role creates later, silently, migration after migration.

## Reading it in the audit

Listed under Security by `khazad audit --security`; the finding names the creating role, the object kind and the schema. Scope `schema`: it comes from a migration.

`khazad migrations lint` flags the `ALTER DEFAULT PRIVILEGES ... GRANT ... ON TABLES | SEQUENCES TO PUBLIC` of a migration at its `file:line`.

## How to fix

```sql
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO app;
```

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires on `pg_default_acl` entries for tables and sequences with grantee `PUBLIC`. Functions and types are left out: `EXECUTE` and `USAGE` to `PUBLIC` are their built in defaults.

In a migration: `ALTER DEFAULT PRIVILEGES` granting on tables or sequences to `PUBLIC`.

## Sources

- https://www.postgresql.org/docs/current/sql-alterdefaultprivileges.html
- https://www.postgresql.org/docs/current/ddl-priv.html
