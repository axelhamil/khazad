# KZD-21 Tenant predicate and RLS checks (static and catalog)

Epic E8 Coverage. Size M. Phase 3.

## Why

Research P3: a missing tenant filter is a data leak and a perf bug (a scan over all tenants), RLS drift between code and catalog is silent. Static checks on Drizzle code plus a catalog read catch both before production.

## Scope

- Static: Drizzle queries on tables with a configured tenant column that lack the predicate (with an ignore mechanism for admin queries).
- Catalog: tables with a tenant column and no RLS policy, RLS enabled without policy, policies whose predicate disagrees with the configured tenant column.
- Sensitive column hints optional, config driven.

## Out of scope

- Fixing policies automatically
- Auth model analysis

## Acceptance criteria

- [ ] Planted defect and control per rule (missing predicate, no policy, drifted policy); `pnpm bench:run` 0 false alarm, 0 false keep.
- [ ] Test: a query filtered through a view or a joined parent that carries the tenant predicate is not reported (control).
- [ ] `pnpm check:rules` passes; findings carry file:line.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-01: tenant columns from config
- KZD-04: new rule fiches and the check
- KZD-18: reuses the Drizzle AST scan

## Touches

`modules/security` (static) and `modules/health` or a new catalog reader in `packages/pg`, `bench/`, `docs/rules/`.

## Risks and notes

- Static predicate detection is heuristic: precision first, document what is not detected.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
