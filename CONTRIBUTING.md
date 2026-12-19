# Contributing

Read `AGENTS.md` first (root and the folder you touch): it holds the boundaries, the safety invariants and the traps. `apps/` is what ships, `modules/` one feature each, `packages/` the shared technical kit, `bench/` the planted defects, `infra/` the repo checks and the docs site.

## Setup

Bun and pnpm are pinned in `mise.toml` (`mise install`). Tests and the bench need Docker.

```sh
pnpm install
cd fixtures/drizzle-app && bun install
cd ../eval/drizzle-app && bun install
cd ../vulnerable-drizzle-app && bun install
cd ../../prisma-app && bun install   # its postinstall runs prisma generate
docker compose build pg18
```

## Checks

The `pre-push` hook runs lint, types, `check:rules` and `check:surfaces`; the `checks` job of CI (`.github/workflows/ci.yml`) runs the full chain below, so run it locally before opening a pull request.

| Command | What it checks |
| --- | --- |
| `pnpm ci:check` | Biome lint and format |
| `pnpm check:boundaries` | dependency-cruiser rules of `.dependency-cruiser.cjs` |
| `pnpm turbo run type-check test` | TypeScript strict, `bun test --isolate` per workspace |
| `pnpm check:duplication` | jscpd, 3 % threshold |
| `pnpm check:unused` | knip: dead files, exports, dependencies |
| `pnpm check:kit-jsdoc` | JSDoc on every public export of `packages/*` and `modules/*` |
| `pnpm check:agents` | generated agent adapters match `tools/agents` sources and stay under the token budget |
| `pnpm check:docs-count` | counts quoted in docs match the code |
| `pnpm check:leaks` | no personal path, private name, secret or `.env` in tracked files |
| `pnpm check:rules` | one fiche per rule id in `docs/rules/`, same headings, no stray fiche |
| `pnpm check:surfaces` | the CLI, the MCP tools, the README, `docs/mcp.md` and every quoted `khazad` command agree |
| `pnpm docs:build` | docs site builds, one page per rule id, no broken internal link or anchor |
| `pnpm check:package` | `npm pack --dry-run` of the staged package lists the assets, no test or fixture; `release.yml` has OIDC and no npm token; README pins `scripts/install.sh`; the Action examples pin the released tag |

The `install-smoke` job of CI installs the packed tarball outside the checkout, runs it and drives its MCP server with a client. The `eval` job adds `pnpm bench:run` (planted defects, see `bench/AGENTS.md`). A failing check is fixed at its cause, never silenced.

### Docs site

`pnpm docs:build` renders `README.md`, the root docs, `docs/` and the rule fiches into `infra/site/dist` (open it with any static server). A finding's fiche lives at `rules/<rule_id>.html`. Write links between docs as relative markdown links (`docs/rules/n_plus_one.md`): the build rewrites them and fails on one that goes nowhere.

### Changing a command or an option

A change to a CLI command or option covers every surface in the same pull request: the CLI and its `--help`, the MCP tool (`apps/mcp/src/tools.ts`), the agent prompts and slash commands (`tools/agents`), the plugins, `README.md` and the docs. `pnpm check:surfaces` finds a missing tool, input, table row or a quoted option that no longer exists. What the MCP server leaves out on purpose goes in `infra/checks/surface-exclusions.ts` with its reason. The wording, the examples and the demo videos are yours to check.

### Adding a command

1. Write it in its module (`src/commands/`, returned by `create<Name>Commands`), or in `apps/cli/src/commands/` when it sits on a package.
2. List it in `HELP_ORDER` of `apps/cli/src/cli.container.ts`, which throws at load without it.
3. Add its `result` schema to `outputSchemas` in `packages/contract/src/outputs.ts`, then `pnpm --filter @packages/contract schema`.
4. Expose it as a tool (`apps/mcp/src/tools.ts` and the table of `docs/mcp.md`) or exclude it with a reason, then give it a row in the commands table of `README.md`.
5. Pin its help and its output: `cd apps/cli && UPDATE_GOLDEN=1 bun test --isolate src/__TESTS__/offline-snapshots.test.ts` (no database) or `output-snapshots.test.ts` (Docker), then read the diff. A new or changed option changes these goldens too.

### Counts in docs

`check:docs-count` reads "N harnesses", "N agents", "N rule ids", "N CLI commands" and "N tickets" (digits or words up to twenty) in tracked markdown and compares them with the code. Write "CLI commands", not "commands": plain "commands" and "rules" are not read. Research notes, `docs/plans/`, roadmap tickets and `CHANGELOG.md` are skipped.

### Leaks

`check:leaks` scans every tracked file, generated adapters and fixtures included. Write paths relative to the repo or with placeholders (`<workspace>/`), never a home directory. Client, employer and people names are listed as salted hashes in `infra/checks/leaks.sha256`: `bun infra/checks/check-leaks.ts --hash <name>` prints the line to add.

## Adding a finding rule

1. Append its id to `RULE_IDS` in `packages/contract/src/rule-ids.ts` (never rename or remove one within a `schemaVersion`), then regenerate the JSON schema: `pnpm --filter @packages/contract schema`.
2. Give it its SARIF level in `packages/contract/src/sarif.ts`.
3. Implement it in the module that owns the analysis (plan rules: `modules/measure/src/domain/plan-analysis.ts`; catalog security rules: `CATALOG_SECURITY_RULE_IDS`, a severity and CWE in `SECURITY_RULE_META`, `modules/health/src/infrastructure/security-findings.ts`; code security rules: `CODE_SECURITY_RULE_IDS`, `modules/security`; migration lock rules: an entry with a `rule` in `modules/migration-lint/src/domain/lock-table.ts`, traced on every major; migration security rules: `MIGRATION_SECURITY_RULE_IDS` or a catalog id, a detector in `modules/migration-lint/src/domain/security-review.ts`), test first, one scenario per behavior in that module's `src/__TESTS__/`.
4. Write its fiche `docs/rules/<rule_id>.md` (copy a neighbor: the title, a one line summary, the six headings in order, `SECURITY_FICHE_HEADINGS` for a security rule, a source URL per version claim checked against the PostgreSQL docs); `pnpm check:rules` fails without it.
5. Plant a defect that triggers it (next section), or say in the pull request why the bench cannot hold one (timing or cache dependent rules go to `NOISY_RULES`), and list its threshold in `FINDING_THRESHOLDS` and `docs/thresholds.md`.

## Adding a planted defect

1. Plant the schema or data in `fixtures/eval/schema.sql` (`security.sql` for catalog security rules) and `fixtures/eval/seed.sql`, sized well above the rule's threshold (see `bench/AGENTS.md`).
2. Add the query, Drizzle or Prisma snippet in `fixtures/eval/defects/`, or a drizzle-kit migrations folder in `fixtures/eval/migrations/` (with its safe control).
3. Add its entry to `bench/defects.ts`: command, args, expected rule ids (or advisor winner); a control expects the absence of structural rules. A catalog rule names its object: `flagged` for the defect, `notFlagged` for the control planted next to it.
4. `pnpm bench:run --only <id>`, then the full `pnpm bench:run`: 0 false alarm, 0 false keep.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/), checked by commitlint, subject in lower case. They drive release-please (see `RELEASING.md`): `feat` bumps the minor, `fix` the patch, a breaking change the minor while in `0.x`. No version, tag or `CHANGELOG.md` edit by hand.

## Pull requests

Branch from `dev` and open the pull request against `dev`, the integration branch; `main` only receives releases from `dev`.

`dev` takes squash merges only, once these checks are green: `Scope`, `Checks`, `Package and install smoke`, `Eval (planted defects, PostgreSQL 18)`, `Action on the Drizzle fixture`. `gh pr merge --auto --squash` merges as soon as they are. A pull request that only changes docs skips the test suites and the bench (`scope` job of `ci.yml`).

Dependabot opens grouped updates every Monday; minor and patch ones merge themselves on green checks, a major waits for a person. Actions are pinned to a commit, with the version in a comment: GitHub refuses a tag.
