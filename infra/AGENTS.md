# infra

Workspace `@infra/checks`: repo check scripts (`checks/`), the docs site generator (`site/`) and the `pg18` compose image (`docker/postgres-hypopg/`).

- `checks/boundaries.test.ts` runs the real `depcruise` and `.dependency-cruiser.cjs` on `checks/__fixtures__/boundaries/`, copied to a temp dir where `node_modules/@modules/alpha` is symlinked, so `exports` resolution is the real one. Every rule gets a fixture case there.
- `checks/__fixtures__/` is data: excluded from the infra tsconfig, knip and jscpd.
- `check-kit-jsdoc.ts` uses the TypeScript 5 compiler API, one program per workspace whose `exports` name TS files.
- `check-leaks.ts` scans `git ls-files`: private names live only as salted hashes in `checks/leaks.sha256` (`--hash <term>`), and its test assembles seeded leaks at runtime so the test file passes the check itself.
- `check-rules.ts` runs `ficheProblems` of `@packages/contract/rule-fiches`, tested there, on `docs/rules/`. The state of the repo itself is proved by the `check:*` scripts and `docs:build`, never by a test here that runs them again.
- `check-docs-count.ts` imports `COMMANDS` from `apps/cli` and `RULE_IDS`, `HARNESSES` from their packages: the counts come from the code, never a copy.
- `check-surfaces.ts` compares the CLI registry (`COMMANDS`, `GLOBAL_OPTIONS`), the MCP `TOOLS`, the tracked markdown and the `<code>` of the landing (`site/home.ts`); `surface-exclusions.ts` holds what the server leaves out, each with its reason, and a line that excludes nothing fails. A quoted command is read where a shell would run it, not in prose.
- `mcp-smoke.ts` drives the installed package with the MCP client, no database (`scripts/install-smoke.sh`).
- `site/` (`pnpm docs:build`, output `site/dist`, gitignored) has no dependency: `Bun.markdown`, static HTML, inline CSS. `buildSite` is pure, `build.ts` feeds it `khazad --help` and `RULE_IDS`. The landing copy lives in `home.ts`, not in the README; its demo is the README's first video. A new page under `docs/` goes in `pages.ts`, else its links point at GitHub. Links stay relative: the site is served under `/khazad/`.
- `checks/action-scripts.test.ts` tests `scripts/action/*.sh`, the shell of `action.yml`, with fake `khazad`, `npm` and `gh`; `.github/workflows/action.yml` runs the real action.
- Editing `scripts/install.sh` changes the sha256 pinned in `README.md`: `check:package` fails until it is updated.
- `build-package.ts` stages the npm package (`dist/package`, gitignored) from the root version and `apps/cli/package.json`; `check-package.ts` runs the real `npm pack --dry-run` on it and ties `release.yml` (OIDC, no npm token) and the README pin of `scripts/install.sh` to the code, and the Action examples of the docs to the release manifest (`action-pins.ts`: a new example goes between `x-release-please` version comments, its file in `extra-files`). Its tests run the staged bundle from outside the checkout; `install-script.test.ts` runs `scripts/install.sh` against a stub `bun` on `PATH`.
