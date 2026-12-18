# KZD-29 Migration security lint

Epic E8 Coverage. Size S. Phase 3.

## Why

The owner asked for SQL security checks. Migrations are where grants, RLS and functions change, and a drizzle-kit migration can silently disable RLS or open a table to `PUBLIC`. KZD-15 lints migrations for locks; the same parser can flag security regressions before they ship.

## Scope

- Rules on drizzle-kit SQL migrations: `DISABLE ROW LEVEL SECURITY` or `NO FORCE ROW LEVEL SECURITY`, `DROP POLICY`, grants to `PUBLIC`, `SECURITY DEFINER` without `SET search_path`, `CREATE EXTENSION` of an extension from the KZD-27 list, `ALTER ROLE` granting `SUPERUSER` or `BYPASSRLS`.
- Same output and exit codes as `khazad migrations lint`.

## Out of scope

- Lock and rewrite analysis (KZD-15)
- Migrations not produced by drizzle-kit

## Acceptance criteria

- [ ] One planted migration and one safe control per rule in `bench/`; `pnpm bench:run` 0 false alarm, 0 false keep.
- [ ] `pnpm check:rules` passes; findings carry file:line in the migration.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-04: new rule fiches and the check
- KZD-15: reuses the migration parser and command
- KZD-27: shares the risky extension list and the rule ids of the catalog audit

## Touches

`modules/migration-lint`, `bench/`, `docs/rules/`.

## Risks and notes

- Execution: write an implementation plan first; this ticket carries no implementation plan.
