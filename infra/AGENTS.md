# infra

Workspace `@infra/checks`: repo check scripts (`checks/`), the docs site generator (`site/`) and the `pg18` compose image (`docker/postgres-hypopg/`).

- `checks/boundaries.test.ts` runs the real `depcruise` and `.dependency-cruiser.cjs` on `checks/__fixtures__/boundaries/`, copied to a temp dir where `node_modules/@modules/alpha` is symlinked, so `exports` resolution is the real one. Every rule gets a fixture case there.
- `checks/__fixtures__/` is data: excluded from the infra tsconfig, knip and jscpd.
- `check-kit-jsdoc.ts` uses the TypeScript 5 compiler API, one program per workspace whose `exports` name TS files.
- `check-leaks.ts` scans `git ls-files`: private names live only as salted hashes in `checks/leaks.sha256` (`--hash <term>`), and its test assembles seeded leaks at runtime so the test file passes the check itself.
- `check-rules.ts` reads `docs/rules/` and runs `ficheProblems` from `@packages/contract/rule-fiches`; its test builds temp directories (fake id, stray fiche), never edits the real catalog.
- `check-docs-count.ts` imports `COMMANDS` from `apps/cli` and `RULE_IDS`, `HARNESSES` from their packages: the counts come from the code, never a copy.
- `site/` builds the docs site (`pnpm docs:build`, output `site/dist`, gitignored) with `Bun.markdown`, no dependency. `buildSite(root, cliHelp, ruleIds)` is pure and deterministic; `build.ts` only feeds it `khazad --help` and `RULE_IDS` and writes files. Pages come from `README.md`, root docs, `docs/` and one per rule id; a repo link to an unpublished file points at GitHub, a link to nothing, a missing anchor or a rule id without a page fails the build. Links are relative so the site works under `/khazad/`. `.github/workflows/docs.yml` uploads the Pages artifact on pull requests and deploys on release.
- `build-package.ts` stages the npm package (`dist/package`, gitignored) from the root version and `apps/cli/package.json`; `check-package.ts` runs the real `npm pack --dry-run` on it and ties `release.yml` (OIDC, no npm token) and the README pin of `scripts/install.sh` to the code. Its tests run the staged bundle from outside the checkout; `install-script.test.ts` runs `scripts/install.sh` against a stub `bun` on `PATH`.
