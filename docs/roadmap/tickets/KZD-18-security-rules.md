# KZD-18 modules/security: Drizzle AST rules and CVE version ranges

Epic E8 Coverage. Size L. Phase 2.

## Why

Research P2 (security notes): `sql.raw`, dynamic identifiers and `db.execute` with interpolated strings are the injection routes in Drizzle apps, and drizzle-orm versions have CVEs (for example CVE-2026-39356, fixed in 0.45.2). No source rule set exists, so these are written from scratch. BugHunter's value is vulnerability classes as first-class knowledge (gap 8).

## Scope

- AST scan (TypeScript compiler API or a small parser, decided in the plan) of the repo: `sql.raw` with non literal input, `sql.identifier` from variables, `db.execute` with template interpolation, string concatenated queries.
- Version rule: installed drizzle-orm against a committed table of CVE ranges with source URLs; the table is data, checked in CI for shape.
- Findings carry file:line natively (SARIF), with a fiche per rule.

## Out of scope

- Runtime taint tracking
- Non Drizzle ORMs
- Fetching CVE feeds at run time (table is committed, updated by hand with a source)

## Acceptance criteria

- [x] A planted vulnerable file and a safe control per rule in `fixtures/eval/drizzle-app`; `pnpm bench:run` 0 false alarm, 0 false keep.
- [x] Test: the CVE table rejects an entry without a source URL or with an inverted range.
- [x] SARIF for these findings has real locations validating against the schema.
- [x] `pnpm check:rules` passes.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-04: new rule fiches and the check
- KZD-19: shares the located-finding path and the SARIF uri fix

## Touches

new `modules/security`, `packages/contract`, `bench/`, `fixtures/eval/`, `docs/rules/`.

## Risks and notes

- `sql` template with parameters is safe: false alarms on parameterized templates are the main risk, the control set must be broad.
- Verify any CVE id and fixed version against the advisory before committing it.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
