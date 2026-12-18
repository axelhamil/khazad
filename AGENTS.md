# khazad

CLI that measures and optimizes PostgreSQL queries on a local database, used by the `sql-optimizer` agent. Bun + TS strict, pnpm workspaces, turbo. `khazad --help` is the contract.

## Layout

- `apps/cli`: the `khazad` binary, composition root. `apps/mcp`: the MCP server (stdio) `khazad mcp` starts, see its `AGENTS.md`. `apps/opencode-plugin`: the OpenCode plugin the npm package exports, see its `AGENTS.md`. `bin/khazad`: the shim both harness plugins put on the agent's `PATH` (package bundle, else checkout source, else `bunx` at the pinned release); `.claude-plugin/` makes the repo root the Claude Code plugin, `plugins/khazad-mcp` is the optional one that declares the MCP server.
- `modules/<name>` (`@modules/<name>`): one feature each (`measure`, `drizzle`, `prisma`, `autopilot`, `health`, `index-advisor`, `migration-lint`, `report`, `security`, `seed`, `state`); common rules in `modules/AGENTS.md`.
- `packages/<name>` (`@packages/<name>`): technical kit (`kit`, `pg`, `contract`, `agents`, `tui`, `test`, `typescript-config`); no command and no module import, but `pg` holds the catalog readers several modules share (see `packages/pg/AGENTS.md`).
- `fixtures/`: SQL seeds, ORM snippets, the Drizzle and Prisma fixture apps, the planted defects of `eval/` and the seed and query snippets of the real app eval (`real-app/`) (not workspaces: `bun install` in `fixtures/drizzle-app`, `fixtures/eval/drizzle-app`, `fixtures/eval/vulnerable-drizzle-app` and `fixtures/prisma-app`).
- `bench/`: planted defects harness. `docs/`: `research/` (source report and notes), `plans/`, `known-limitations.md` (gaps not closed, each with its reason), `rules/<rule_id>.md` (one fiche per `RULE_IDS` entry, served by `khazad rules`, checked by `check:rules`).
- `infra/`: `checks/` (repo check scripts and their tests, workspace `@infra/checks`), `docker/postgres-hypopg/` (the `pg18` compose image: PostgreSQL 18 + HypoPG). `scripts/`: `install.sh` (the one line installer, its sha256 pinned in `README.md`), `install-smoke.sh` and `action/` (the shell of the composite GitHub Action `action.yml` at the root: `install.sh`, `run.sh`, `comment.sh`, tested with fake `khazad`, `npm` and `gh` in `infra/checks/action-scripts.test.ts`; its default `version` is bumped by release-please, as are `bin/khazad` and `.claude-plugin/plugin.json`, `docs/github-action.md`, proved by `.github/workflows/action.yml`). `tools/agents/`: harness neutral agent sources and their committed generated adapters (see its `AGENTS.md`), installed by `khazad install` (`agents install` kept as alias).

Packages and modules ship TS source (`exports` point at `src/`), nothing builds; a module reaches another module only through a port bound in `apps/cli`.

Boundaries are enforced by `.dependency-cruiser.cjs` (`check:boundaries`), each rule named and explained there; the module side is in `modules/AGENTS.md`. Packages import no module, `bench` stays outside the product.

## Surfaces

A change to a CLI command or option covers every surface in the same PR: CLI and `--help`, MCP tools (`apps/mcp/src/tools.ts`), agent prompts and slash commands (`tools/agents`), plugins, `README.md` and the docs site.
`check:surfaces` proves it from the real command registry and tool list; what the MCP server leaves out goes in `infra/checks/surface-exclusions.ts` with its reason.
It cannot read meaning: check the wording, the examples and the demo videos by hand.

## Scripts

`pnpm test` (turbo, `bun test --isolate` per workspace), `pnpm type-check`, `pnpm check` (biome), `pnpm fix`, `pnpm check:boundaries`, `check:duplication` (jscpd), `check:unused` (knip), `check:kit-jsdoc` (JSDoc on every export reachable from a `packages/*` or `modules/*` `exports`), `check:agents` (generated adapters match `tools/agents` sources; `--write` regenerates), `check:docs-count` (counts quoted in docs match the code), `check:leaks` (no personal path, hashed private name, secret or `.env` in tracked files), `check:rules` (every rule id has one fiche in `docs/rules/` with the shared headings, no stray fiche), `check:surfaces` (see Surfaces), `check:package` (`npm pack --dry-run` content, OIDC in `release.yml`, install script pin, Action examples on the released tag), `build:package` (stages `dist/package`, its README pinned to the `v<version>` tag by `infra/checks/npm-readme.ts`), `docs:build` (docs site into `infra/site/dist`, fails on a broken internal link or a rule id without a page), `bench:run` (planted defects eval, see `bench/AGENTS.md`), `eval:real` (khazad on a real app against a hand labeled set) and `eval:agent` (end to end agent run, costs money, on demand), see `docs/eval/real-app.md`. Tests need Docker.

Hooks (husky): `pre-commit` lint-staged (Biome), `commit-msg` commitlint, `pre-push` lint, types, `check:rules` and `check:surfaces` (no Docker, instant). CI (`.github/workflows/ci.yml`) runs the full chain on pull requests and pushes to `main` and `dev`, its `install-smoke` job installs the packed tarball outside the checkout and drives its MCP server, its `eval` job adds `pnpm bench:run`: run the chain yourself before asking for a merge. `eval-real.yml` runs `pnpm eval:real` on `main` and nightly, `eval-agent.yml` the agent eval on demand only. `release.yml` runs release-please on every push to `dev` with the GitHub App token (`vars.BOT_CLIENT_ID`, `secrets.BOT_PRIVATE_KEY`): merging its `chore: release` PR tags a pre-release, fast-forwards `main` (releases only) and publishes to npm. `CHANGELOG.md` is release-please's only (`RELEASING.md`); `CONTRIBUTING.md` holds setup and how to add a rule or a planted defect.

## Safety invariants

- Local databases only (localhost, 127.0.0.0/8 dotted-decimal, `[::1]`, a unix socket, compose service names starting with a letter), prod, staging and cloud names refused, only connection URL parameters allowed (`host` as one socket path, `port`, `user`, `password`, `ssl*`, `application_name`, `connect_timeout`; never `client_encoding`, `options` or another setting), no override flag by design.
- Every unit of work is `BEGIN [READ ONLY] ... ROLLBACK` on one reserved connection: khazad never commits. Only test fixtures on throwaway containers commit.
- Not transactional, so they persist after the rollback: ANALYZE (`--analyze`, a setup) and CREATE INDEX update `pg_class.reltuples/relpages` in place and reset the analyze counters (`n_mod_since_analyze`, `last_analyze`), which postpones autoanalyze and hides `stale_stats` from later dossiers; investigate reads its table facts before any setup or `--analyze` of the run. Said in `--help`.
- No load loops.
- Threat model (`SECURITY.md`): khazad guards against accidents in good-faith SQL and ORM code, not adversarial input. Guaranteed: the local-only URL guard, every unit of work rolled back, accidental transaction control refused in setups, `--index`, the measured query and `db` statements of a `--run` snippet, one statement per extended query (also a snippet's parameterless `db.execute` with `bun-sql`; with `node-postgres`/`postgres-js` and Prisma's `pg` a commit the guard misses is only detected, exit 4). Not guaranteed: non-transactional effects of explicit SQL (`dblink_exec`, `COPY ... PROGRAM`/file, replication slots, `pg_terminate_backend`, `setval`, `pg_stat_reset`), and a `--run` snippet that opens its own connection. A change that weakens a guarantee updates `SECURITY.md`, `--help` and the agent prompt in the same commit.

## Dependencies

No runtime dependency (Bun.SQL is the driver), except Zod, allowed in `@packages/agents` and `@packages/contract` only, and the MCP SDK (`@modelcontextprotocol/server`) with Zod, allowed in `apps/mcp` only (the SDK needs a Zod schema per tool; its client is a dev dependency of the tests and of `infra`). `@opencode/plugin` is not a dependency: its `Plugin.define` is the identity, the API used is typed in `apps/opencode-plugin/src/opencode.ts`.

The CLI is published to npm by `release.yml` (trusted publishing OIDC, no token; see `RELEASING.md`), as one bundled `khazad.js` plus the bundled `mcp.js` and `opencode-plugin.js`, with the licences of what they bundle, staged by `infra/checks/build-package.ts`: never publish by hand, no release number or tag by hand.
