# app_role_create_privileges

The app role can create roles (`CREATEROLE`) or databases (`CREATEDB`).

## Why it is a risk

An app role that creates roles can grant itself or a new role wider rights (before 16, `CREATEROLE` could alter any non superuser role); `CREATEDB` lets an attacker fill the disk or clone a template database.

## Reading it in the audit

Listed under Security by `khazad audit --security` when an app role is given; the finding lists which attribute is set. Scope `environment`: an environment fact: local roles rarely match prod, check the prod role by hand.

## How to fix

```sql
ALTER ROLE app NOCREATEROLE NOCREATEDB;
```

## PostgreSQL versions

16 and later narrow `CREATEROLE` to the roles it created (with `ADMIN OPTION`); 13 to 15 let it manage every non superuser role.

## Threshold

Fires when `rolcreaterole` or `rolcreatedb` is true for the app role.

## Sources

- https://www.postgresql.org/docs/current/role-attributes.html
- https://www.postgresql.org/docs/16/release-16.html
