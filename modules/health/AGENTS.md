# @modules/health

`probe`, `stats`, `audit`, `statements`: catalog reads only. `src/catalog-security.ts` (root adapter) gives `khazad security` the findings of `audit --security`.

- `DdlRenderer` (bound to the Drizzle module) takes absolute `repo` and `schema` paths and throws a `KhazadError` when the repo has no such table or column: the finding then keeps its hint with the reason, no fix.
- A security check of `infrastructure/security-findings.ts` that cannot run (no app role, no tenant column, unreadable catalog) is a `notChecked` entry, never a silent pass: declare every catalog its SQL reads.
