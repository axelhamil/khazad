# external_access_extension

An extension or language in the database reaches outside it: other servers, the server's files, or unsandboxed code.

## Why it is a risk

`dblink` and `postgres_fdw` open connections from the database server (to internal hosts too), `file_fdw` reads server files, an untrusted procedural language (`plpython3u`, `plperlu`) runs code as the server's OS user. An injection then reaches beyond the database.

## Reading it in the audit

Listed under Security by `khazad audit --security`; one finding per extension or language. Scope `schema`: `CREATE EXTENSION` comes from a migration.

`khazad migrations lint` flags the `CREATE EXTENSION` of one of these extensions in a migration, at its `file:line`.

## How to fix

Drop what the app does not use, and grant its functions to the roles that need them only:

```sql
DROP EXTENSION dblink;
```

## PostgreSQL versions

13 to 19: same behavior; installing an untrusted language needs a superuser.

## Threshold

Fires on `dblink`, `postgres_fdw`, `file_fdw` in `pg_extension` and on any procedural language with `lanpltrusted` off.

In a migration: `CREATE EXTENSION` of `dblink`, `postgres_fdw` or `file_fdw`, the list `audit --security` uses (`EXTERNAL_ACCESS_EXTENSIONS`).

## Sources

- https://www.postgresql.org/docs/current/dblink.html
- https://www.postgresql.org/docs/current/file-fdw.html
- https://www.postgresql.org/docs/current/plpython.html
