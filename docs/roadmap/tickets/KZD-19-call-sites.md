# KZD-19 Call sites: Drizzle stack capture, file:line in findings and SARIF

Epic E8 Coverage. Size L. Phase 1.

## Why

P0 ruling: Drizzle findings are never located, so SARIF is empty for them and code scanning shows nothing (P0 progress, Task 6). A finding that does not point at a line is hard to act on and useless in a PR. Research P2 lists `.comment()` tags and mapping `pg_stat_statements` back to code.

## Scope

- In `--run` mode capture the call site (stack frame outside drizzle-orm and node_modules) for each emitted statement; carry it in the contract as location.
- `.comment()` or `sqlcommenter` style tag option to map `pg_stat_statements` rows back to code, documented as opt-in.
- SARIF: relative `uriBaseId`, no absolute or `../` paths dropped by code scanning, with a committed test parsing `--file --json` locations through `parseEnvelope` (both P0 deferred minors).
- Human output prints file:line.

## Out of scope

- N+1 by data scale (KZD-25)
- Static AST locations (KZD-18)

## Acceptance criteria

- [ ] Test on `fixtures/eval/drizzle-app`: the N+1 finding carries the repository file and line of the loop call, asserted exactly.
- [ ] SARIF test: all result URIs are relative to `uriBaseId`, an absolute input path is rewritten; validates with ajv.
- [ ] Build mode (no run) keeps working with no location and no error.
- [ ] `pnpm bench:run` 0 false alarm, 0 false keep (location asserted in at least one defect).
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- None.

## Touches

`modules/drizzle`, `packages/contract` (location schema, SARIF), `apps/cli`, `bench/`.

## Risks and notes

- Stack frames differ across drivers and Bun versions: assert on the last user frame only.
- Source maps are out of scope: run mode reads TS directly through Bun.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
