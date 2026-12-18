# public_table_grant

A table, view or sequence grants privileges to `PUBLIC`: every role, present and future, holds them.

## Why it is a risk

`PUBLIC` covers every role of the server, including roles created later for other apps, reporting or support. A grant meant for one role leaks the data to all of them.

## Reading it in the audit

Listed under Security by `khazad audit --security`; one finding per relation with the privileges granted. Scope `schema`: the grant comes from a migration and follows it to prod.

`khazad migrations lint` flags the `GRANT ... ON [TABLE | SEQUENCE | ALL TABLES IN SCHEMA] ... TO PUBLIC` of a migration at its `file:line`; the node is the granted object.

## How to fix

```sql
REVOKE ALL ON price_list FROM PUBLIC;
GRANT SELECT ON price_list TO app;
```

## PostgreSQL versions

13 to 19: no privilege goes to `PUBLIC` on tables by default, so every such grant is explicit.

## Threshold

Fires on tables, partitioned tables, views, materialized views, foreign tables and sequences whose ACL has grantee `PUBLIC`; objects of an extension and system schemas excluded.

In a migration: a `GRANT` on tables or sequences whose grantees include `PUBLIC`.

## Sources

- https://www.postgresql.org/docs/current/ddl-priv.html
- https://www.postgresql.org/docs/current/sql-revoke.html
