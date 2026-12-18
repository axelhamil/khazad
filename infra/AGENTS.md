# infra

Workspace `@infra/checks`: repo check scripts (`checks/`) and the `pg18` compose image (`docker/postgres-hypopg/`).

- `checks/boundaries.test.ts` runs the real `depcruise` and `.dependency-cruiser.cjs` on `checks/__fixtures__/boundaries/`, copied to a temp dir where `node_modules/@modules/alpha` is symlinked, so `exports` resolution is the real one. Every rule gets a fixture case there.
- `checks/__fixtures__/` is data: excluded from the infra tsconfig, knip and jscpd.
- `check-kit-jsdoc.ts` uses the TypeScript 5 compiler API, one program per workspace whose `exports` name TS files.
- `check-leaks.ts` scans `git ls-files`: private names live only as salted hashes in `checks/leaks.sha256` (`--hash <term>`), and its test assembles seeded leaks at runtime so the test file passes the check itself.
- `check-rules.ts` reads `docs/rules/` and runs `ficheProblems` from `@packages/contract/rule-fiches`; its test builds temp directories (fake id, stray fiche), never edits the real catalog.
- `check-docs-count.ts` imports `COMMANDS` from `apps/cli` and `RULE_IDS`, `HARNESSES` from their packages: the counts come from the code, never a copy.
