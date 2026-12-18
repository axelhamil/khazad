# schema_create_to_public

Every role can create objects in this schema (`CREATE` granted to `PUBLIC`).

## Why it is a risk

A role that can create in a schema on the search_path can plant a function or operator with the same name and a better matching signature than yours: other roles, SECURITY DEFINER functions included, then run its code. This is the CVE-2018-1058 pattern.

## Reading it in the audit

Listed under Security by `khazad audit --security`; one finding per schema. Scope `environment`: the default depends on the server version and on how the database was created.

`khazad migrations lint` flags the `GRANT CREATE` (or `ALL`) `ON SCHEMA ... TO PUBLIC` of a migration at its `file:line`.

## How to fix

```sql
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
```

Grant `CREATE` only to the migration role.

## PostgreSQL versions

13 and 14: `public` grants `CREATE` to `PUBLIC` by default, so this fires on a fresh database. 15 and later: revoked by default (`public` owned by `pg_database_owner`), but a cluster upgraded from 14 keeps the old grant.

## Threshold

Fires when the schema ACL (or its default) has `CREATE` for grantee `PUBLIC`; system schemas (`pg_*`, `information_schema`) excluded.

In a migration: a `GRANT` of `CREATE` or `ALL` on a schema whose grantees include `PUBLIC`; `USAGE` alone is not flagged.

## Sources

- https://www.postgresql.org/docs/current/ddl-schemas.html#DDL-SCHEMAS-PATTERNS
- https://www.postgresql.org/docs/15/release-15.html
- https://wiki.postgresql.org/wiki/A_Guide_to_CVE-2018-1058:_Protect_Your_Search_Path
