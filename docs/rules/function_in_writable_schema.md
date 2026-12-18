# function_in_writable_schema

The app role can create objects in a schema that holds functions.

## Why it is a risk

A role that can create in the schema of a function can add an overload with a better matching signature, or objects the function calls by an unqualified name, and change what runs for every caller.

## Reading it in the audit

Listed under Security by `khazad audit --security` when an app role is given; one finding per schema with its function count. Scope `environment`: it depends on the app role's grants and ownership.

## How to fix

Keep functions in a schema only the migration role can write:

```sql
REVOKE CREATE ON SCHEMA api FROM app;
```

## PostgreSQL versions

13 to 19: same behavior; on 13 and 14 `public` is writable by every role unless revoked.

## Threshold

Fires on schemas where `has_schema_privilege(app_role, schema, 'CREATE')` is true and that hold at least one function outside an extension; system schemas excluded.

## Sources

- https://www.postgresql.org/docs/current/ddl-schemas.html#DDL-SCHEMAS-PATTERNS
- https://www.postgresql.org/docs/current/typeconv-func.html
