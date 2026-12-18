# KZD-35 Real app false alarms: tenant scoping and Limit-cut estimates

Epic E8 Coverage. Size M. Phase 5. Security.

## Why

The real-app eval (KZD-22) measured 6 false alarms on nextjs/saas-starter: 5 `tenant_predicate_missing` on reads the app scopes another way, and 1 `estimate_off` on a scan a `LIMIT` cut short. Each one teaches users to ignore the rule.

## Scope

- `tenant_predicate_missing` recognises two scopings read from the code: a `where` with `eq()` on the table's user column (`user_id`: the signed-in user's own rows), and a write or read whose `eq()` takes its value from a row a query of the same table just read (that read is checked on its own).
- A user column only in a join condition, a `ne()`, a user value on a table without a user column, or a row read from another table still fire.
- `estimate_off` skips an overestimate on a node whose rows a parent `Limit` cut: the Limit returned its planned rows and every node between streams (joins on their outer side, Gather, Append...). Underestimates, nodes under a Sort, Hash or aggregate, and a Limit that ran dry still fire.
- A case the shape cannot settle keeps its alarm, with the reason in the labels.

## Out of scope

- Value provenance (where the `user.id` comes from): the rule checks the predicate, not the source of its value, as for the tenant column.
- A configurable list of owner columns.

## Acceptance criteria

- [x] Tests first: the real code shapes (user column read, relational `findFirst`, update of the row just read, scan cut by a Limit) fail before the change; controls that must still fire pass before and after.
- [x] `pnpm bench:run`: `detected 50/50, falseAlarms 0, falseKeeps 0`, with the planted defects `tenant-predicate-owner-join` and `estimate-off` and the controls `tenant-predicate-safe` (two new cases) and `estimate-limit-cut`.
- [x] `pnpm eval:real`: `detected 16/18, falseAlarms 1 (known 1, new 0), precision 0.94`. The one kept: the sign up invitation read by id and email from the form, the same shape as a customer read by email that leaks across tenants.
- [x] Known false alarms list, known limitations, rule fiches and README eval numbers updated with the measured result.

## Depends on

- KZD-21: the tenant rule
- KZD-22: the real-app eval and its labels

## Touches

`modules/security/src/services/tenant-scan.ts`, `modules/measure/src/domain/plan-analysis.ts`, `bench/`, `fixtures/eval/`, `docs/`.
