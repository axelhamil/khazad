# @modules/security

`security`: Drizzle injection routes in the code and drizzle-orm CVEs, read from files, no database session. Needs `RepoPackages` (bound to drizzle's `installedPackage`: a package as the repo resolves it).

- The code rules parse with the repo's own `typescript`, imported from its install (khazad has no runtime dependency); its types come from the devDependency, type-only, and the loaded module passes `isTypeScriptApi` first. Missing typescript or drizzle-orm is a `notChecked` entry, never a silent pass.
- Precision first: a call or concatenation fires only when its text is not static in the same file (`services/code-scan.ts`); every new pattern gets a control in `fixtures/eval/drizzle-app/src/security/` and `bench/defects.ts`.
- `domain/drizzle-orm-advisories.ts` is data updated by hand, each entry with its GHSA id, CVE and https source, checked against the advisory before commit; `advisoryProblems` (tested) rejects a missing source or an inverted range. Ranges compare with `Bun.semver.order`, prereleases included.
- Rule ids join `SECURITY_RULE_IDS` (`@packages/contract/rule-ids`): fiche with `SECURITY_FICHE_HEADINGS`, SARIF level and `SECURITY_RULE_META` (severity, CWE).
