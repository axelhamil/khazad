# KZD-28 Drizzle security footguns: lost filters, unbounded writes, mass assignment

Epic E8 Coverage. Size M. Phase 3.

## Why

The owner asked for Drizzle security checks beyond injection. The worst Drizzle incidents are silent scope losses, not injections. An `and()` of optional filters that all resolve to `undefined` gives `.where(undefined)`, so the query runs on every row. An `update` or `delete` without `.where` touches the whole table. `.values(body)` or `.set(body)` from an unvalidated request writes columns the user must not control.

## Scope

- AST rules on top of the KZD-18 scan:
  - `.where()` whose argument can be `undefined` (`and`/`or` of optional conditions, ternary with `undefined`), on `select`, `update` and `delete`;
  - `db.update(t).set(...)` and `db.delete(t)` without `.where`;
  - mass assignment: `.values()` or `.set()` fed by a request object or a spread of it with no schema parse (`drizzle-zod`, Zod, valibot) in between;
  - `like`/`ilike` with unescaped user input (wildcard injection, full scan);
  - `.limit()` or `.offset()` taken from input without a cap.
- Behavior of `and()`, `or()` and `.where(undefined)` confirmed in the installed drizzle-orm source and recorded in the fiche, per version.
- Findings with file:line, a fiche per rule, the Drizzle fix in the fiche.

## Out of scope

- Inter-procedural taint tracking beyond one function and its direct callers
- Auth and authorization logic

## Acceptance criteria

- [ ] One planted file and one safe control per rule in `fixtures/eval/drizzle-app` (the control for the lost filter: a guard that rejects an empty filter set); `pnpm bench:run` 0 false alarm, 0 false keep.
- [ ] Test, run mode: the planted lost filter really returns every row of the seeded table and the control does not (proof the rule describes real behavior).
- [ ] `pnpm check:rules` passes; SARIF carries `security-severity` and a CWE tag per rule.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-04: new rule fiches and the check
- KZD-18: reuses the Drizzle AST scan and the located-finding path

## Touches

`modules/security`, `fixtures/eval/drizzle-app`, `bench/`, `docs/rules/`.

## Risks and notes

- Mass assignment detection is heuristic: report only when the source is visibly a request (`req.body`, `c.req.json()`, `await request.json()`) and no schema parse sits between.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
