# khazad

CLI that measures and optimizes PostgreSQL queries on a local database, driven by people and by the agents it installs (`sql-optimizer`, `sql-verifier`).
`khazad --help` is the public contract. From source: `bun apps/cli/src/main.ts --help`.

Each folder's `AGENTS.md` holds the rules of that folder: read it before changing a file there, `modules/AGENTS.md` included for any module.

## Commands

Setup, also needed in a new worktree:

- `pnpm install`
- `bun install` in each of `fixtures/drizzle-app`, `fixtures/prisma-app`, `fixtures/eval/drizzle-app`, `fixtures/eval/vulnerable-drizzle-app` (not workspaces)
- `docker compose build pg18` (PostgreSQL 18 + HypoPG)

While working:

- One test file, from its workspace: `cd modules/measure && bun test --isolate src/__TESTS__/verdict.test.ts`
- One workspace: `pnpm --filter @modules/measure test`, same with `type-check` (the CLI workspace is named `khazad`, not `@apps/cli`)
- `pnpm fix`: Biome, writes
- A command on a real server: `docker compose up -d pg18` if it is not running, then `bun apps/cli/src/main.ts probe --url postgres://postgres:khazad@127.0.0.1:55418/khazad`
- `pnpm bench:run --only <id>`: one planted defect (Docker)

Before a pull request, the chain CI runs:

- `pnpm ci:check`
- `pnpm turbo run type-check test` (Docker)
- `pnpm check:boundaries`
- `pnpm check:duplication`
- `pnpm check:unused`
- `pnpm check:kit-jsdoc`
- `pnpm check:agents`
- `pnpm check:docs-count`
- `pnpm check:leaks`
- `pnpm check:rules`
- `pnpm check:surfaces`
- `pnpm docs:build`
- `pnpm check:package`
- `pnpm bench:run` (Docker)

What each one proves: `CONTRIBUTING.md`. The pre-push hook runs only lint, types, `check:rules` and `check:surfaces`.
Tests need Docker in `khazad`, `@apps/mcp`, `@modules/migration-lint` and `bench`, nowhere else.

## Never break

- Local databases only: the URL guard, then the check of the server right after connecting (a local URL can hide a tunnel). No override flag, by design: never add one.
- Every unit of work is `BEGIN [READ ONLY] ... ROLLBACK` on one reserved connection. khazad never commits; only test and bench fixtures do, in databases they created. Without `--write` the user's query runs read only, also after a setup or a candidate index needed write mode.
- User SQL goes one statement per extended-protocol query, so the server refuses a second command the guard missed.
- No load loops: khazad measures a few runs, it never stresses a server.
- khazad guards against accidents in good-faith SQL and ORM code, not against adversarial input. `SECURITY.md` lists what is guaranteed and what is not: a change that weakens a guarantee updates it, `--help` and the agent prompts in the same commit.
- No runtime dependency (Bun.SQL is the driver). Exceptions: Zod in `@packages/contract`, `@packages/agents` and `apps/mcp`; the MCP SDK in `apps/mcp`.
- No version, tag, `CHANGELOG.md` edit or `npm publish` by hand: release-please and `release.yml` own them (`RELEASING.md`), the khazad version `plugins/khazad-mcp` runs included.

## Boundaries that surprise

- A module never imports another module: it declares a port, `apps/cli/src/cli.container.ts` binds it.
- `packages/*` import no module and hold no command. `bench` drives the `khazad` binary from outside and imports no module or app.
- One app never imports another: they ship as separate bundles.
- Packages and modules ship TypeScript source, nothing to build before a test.
- `type-check` is cached on the sources of a workspace and of its dependencies: a workspace that imports another by relative path names it in its own `turbo.json` (`bench#transit`).

## Done means

- Goldens byte-identical. `UPDATE_GOLDEN=1` only when the contract changes on purpose, then read the diff.
- A bug fix has a test that fails without it, in the `src/__TESTS__/` of its workspace.
- A new rule has its fiche in `docs/rules/`, a planted defect and a control: steps in `CONTRIBUTING.md`.
- A new or changed threshold is in `docs/thresholds.md`.
- `pnpm bench:run` at 100 %, 0 false alarm, 0 false keep. Fix the code or the fixture, never the expectation.
- A fix that closes a gap of `docs/known-limitations.md` removes its entry; a gap left open gets one, with its reason.
- The commit that makes a line of an `AGENTS.md` false fixes or deletes it.
- Branch from `dev`, pull request to `dev`. `main` only receives releases.

## Surfaces

A change to a CLI command or option covers every surface in the same pull request:

- the CLI and its `--help`
- the MCP tools (`apps/mcp/src/tools.ts`), or a reason in `infra/checks/surface-exclusions.ts`
- the agent prompts and slash commands (`tools/agents`)
- the plugins (`.claude-plugin`, `plugins/khazad-mcp`, `apps/opencode-plugin`)
- `README.md` and the docs site

`check:surfaces` compares names only: read the wording, the examples and the demo videos yourself. Steps for a new command: `CONTRIBUTING.md`.

## Gotchas

- `ANALYZE` (`--analyze`, or in a setup) and `CREATE INDEX` update `pg_class` and reset the analyze counters in place: the rollback does not undo it, autoanalyze is postponed and later runs miss `stale_stats`.
- A measured write runs for real: sequence values, dead tuples, WAL and trigger effects outside the transaction stay after the rollback, and its row locks block other sessions meanwhile.
- The compose `pg18` server (port 55418) is shared between checkouts and agents: never reset `pg_stat_statements` on it.
- `pnpm eval:agent` costs money: only when asked. `pnpm eval:real` clones and installs a real app (Docker, network).
- `check:leaks` refuses home paths, private names and secrets in tracked files, docs and fixtures included: write repo-relative paths.
