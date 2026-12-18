# security_definer_search_path

A `SECURITY DEFINER` function executable by `PUBLIC` does not fix its `search_path`.

## Why it is a risk

The function runs with its owner's rights but resolves unqualified names with the caller's `search_path`: a caller that can create objects in a schema of that path (or in `pg_temp`) substitutes its own function or table and runs code as the owner.

## Reading it in the audit

Listed under Security by `khazad audit --security`; one finding per function, with its argument types. Scope `schema`: the function comes from a migration.

`khazad migrations lint` flags the `CREATE [OR REPLACE] FUNCTION | PROCEDURE ... SECURITY DEFINER` of a migration without `SET search_path`, at its `file:line`; the node is the function name.

## How to fix

Pin the path, `pg_temp` last, and limit who can call it:

```sql
ALTER FUNCTION f() SET search_path = pg_catalog, pg_temp;
REVOKE EXECUTE ON FUNCTION f() FROM PUBLIC;
```

## PostgreSQL versions

13 to 19: functions get `EXECUTE` for `PUBLIC` by default; 15 and later revoke `CREATE` on `public`, which narrows but does not close the hole (`pg_temp` stays writable).

## Threshold

Fires on `prosecdef` functions without a `search_path=` entry in `proconfig` whose ACL (or its default) gives `EXECUTE` to `PUBLIC`; functions of an extension and system schemas excluded.

In a migration: `SECURITY DEFINER` without a `SET search_path` clause in the same statement, whatever the `EXECUTE` grants (a later `REVOKE` is not followed).

## Sources

- https://www.postgresql.org/docs/current/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY
- https://www.postgresql.org/docs/current/perm-functions.html
