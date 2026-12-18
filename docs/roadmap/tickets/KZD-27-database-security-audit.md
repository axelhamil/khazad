# KZD-27 Database security audit from the catalog

Epic E8 Coverage. Size M. Phase 2.

## Why

The owner asked that khazad also checks SQL and Drizzle security, not only speed. KZD-18 covers injection in code and KZD-21 covers tenant isolation, but nothing reads the security posture the schema and the roles give the database. An app role that is superuser or bypasses RLS makes every policy moot. A SECURITY DEFINER function without a fixed `search_path` is a privilege escalation. `PUBLIC` grants open tables to any role.

## Scope

- `khazad audit --security` (or a `security` section of `audit`, decided in the plan): catalog reads only, inside the read-only transaction.
- Role rules for the app role named in the config: superuser, `BYPASSRLS`, `CREATEROLE` or `CREATEDB`, owner of the tables it queries (RLS skipped for owners unless `FORCE ROW LEVEL SECURITY`).
- Privilege rules: `CREATE` on schema `public` granted to `PUBLIC` (default before PG 15), table or sequence grants to `PUBLIC`, default privileges that grant to `PUBLIC`.
- Function rules: `SECURITY DEFINER` without `SET search_path`, executable by `PUBLIC`; functions in a schema writable by the app role.
- Extension rules: extensions that reach outside the database (`dblink`, `postgres_fdw`, `file_fdw`, untrusted procedural languages) installed in the app database.
- Sensitive columns: config driven name patterns (`password`, `token`, `secret`, `api_key`) on plain `text` columns, reported as a hint, never an error.
- Each finding says whether it is a schema fact (follows the migrations to prod) or a local environment fact (roles and settings, to check on prod by hand).

## Out of scope

- Connecting to anything but the local database
- `pg_hba.conf`, TLS and network settings
- Changing roles or grants

## Acceptance criteria

- [x] One planted defect and one control per rule in the eval database (for example a SECURITY DEFINER function with and without `SET search_path`); `pnpm bench:run` 0 false alarm, 0 false keep.
- [x] Test on PG 13 and PG 18: the `public` schema rule follows the version default (fires on 13 with defaults, silent on 18 with defaults).
- [x] Test: a catalog the app role cannot read yields an explicit "not checked" entry, never a silent pass.
- [x] `pnpm check:rules` passes; SARIF carries `security-severity` and a CWE tag per rule.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-01: the app role and the sensitive column patterns come from the config
- KZD-04: new rule fiches and the check

## Touches

`modules/health` or a new `modules/security` catalog reader (shared with KZD-21), `packages/pg`, `packages/contract`, `bench/`, `docs/rules/`.

## Risks and notes

- Local roles rarely match prod: precision first, environment facts stay hints.
- Verify each version default (schema `public`, `password_encryption`) in the PostgreSQL docs of that version before encoding it.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
