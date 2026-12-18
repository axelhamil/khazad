<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <img src="docs/assets/hero-light.svg" alt="khazad: the pillared hall of a dwarf kingdom drawn in fine lines, rows of pillars receding under ribbed vaults that branch like a B-tree index from root to leaves, a stair descending into the deep toward a doorway where a single lantern glows" width="100%">
  </picture>
</p>

<h3 align="center">Speak, friend, and EXPLAIN.</h3>

<p align="center">Measure and optimize PostgreSQL queries on a local database, with numbers instead of guesses. Real <code>EXPLAIN ANALYZE</code> plans, indexes and rewrites compared on buffers, every change rolled back. Built for AI agents, fine by hand.</p>

> [!WARNING]
> **Work in progress.** khazad is in `0.x`. Commands, options and the JSON contract may still change.

<div align="center">

<table>
  <tr>
    <td>Proved by CI</td>
    <td>
      <a href="https://github.com/axelhamil/khazad/actions/workflows/ci.yml"><img alt="ci" src="https://img.shields.io/github/actions/workflow/status/axelhamil/khazad/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=ci"></a>
      <a href="bench/AGENTS.md"><img alt="planted defects" src="https://img.shields.io/badge/planted%20defects-0%20false%20alarm-3F4D66?style=flat-square&logo=postgresql&logoColor=white"></a>
      <a href="docs/eval/real-app.md"><img alt="real app eval" src="https://img.shields.io/badge/real%20app-16%2F18%20detected%2C%206%20false%20alarms-3F4D66?style=flat-square&logo=postgresql&logoColor=white"></a>
    </td>
  </tr>
  <tr>
    <td>Built on</td>
    <td>
      <a href="https://www.postgresql.org"><img alt="PostgreSQL 13 to 19" src="https://img.shields.io/badge/PostgreSQL-13%20to%2019-3F4D66?style=flat-square&logo=postgresql&logoColor=white"></a>
      <a href="https://bun.sh"><img alt="Bun" src="https://img.shields.io/badge/Bun-1.4-3F4D66?style=flat-square&logo=bun&logoColor=white"></a>
      <a href="https://www.typescriptlang.org"><img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3F4D66?style=flat-square&logo=typescript&logoColor=white"></a>
      <a href="https://orm.drizzle.team"><img alt="Drizzle" src="https://img.shields.io/badge/Drizzle-ORM-3F4D66?style=flat-square&logo=drizzle&logoColor=white"></a>
      <a href="https://github.com/HypoPG/hypopg"><img alt="HypoPG" src="https://img.shields.io/badge/HypoPG-hypothetical%20indexes-3F4D66?style=flat-square&logo=postgresql&logoColor=white"></a>
    </td>
  </tr>
  <tr>
    <td>Project</td>
    <td>
      <a href="https://github.com/axelhamil/khazad/releases"><img alt="latest release" src="https://img.shields.io/github/v/release/axelhamil/khazad?include_prereleases&sort=semver&style=flat-square&color=6B7A90&label=release"></a>
      <a href="LICENSE"><img alt="license" src="https://img.shields.io/github/license/axelhamil/khazad?style=flat-square&color=6B7A90"></a>
      <a href="https://www.conventionalcommits.org"><img alt="Conventional Commits" src="https://img.shields.io/badge/Conventional%20Commits-1.0.0-6B7A90?style=flat-square&logo=conventionalcommits&logoColor=white"></a>
      <a href="https://github.com/googleapis/release-please"><img alt="release-please" src="https://img.shields.io/badge/release--please-6B7A90?style=flat-square"></a>
      <a href="https://github.com/axelhamil/khazad/commits/dev"><img alt="commit activity" src="https://img.shields.io/github/commit-activity/w/axelhamil/khazad/dev?style=flat-square&color=6B7A90"></a>
    </td>
  </tr>
</table>

</div>

**khazad** turns "add an index, it looks right" into a measured verdict. Ask an AI agent to speed up a query and it usually guesses; khazad runs the query for real, tries the candidates, keeps the one the numbers prove and leaves the database exactly as it found it.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/demo.png">
    <img src="docs/assets/demo.gif" alt="khazad advise-index in a terminal on 600,000 orders: hypopg screens the candidate indexes, a live amber progress line measures three of them for real, then the table of tried indexes and the winner, (customer_id, status), with a green KEEP badge: buffers -94.4 %, time -97.9 %" width="100%">
  </picture>
</p>

Every candidate above was created for real, measured, then rolled back. Nothing was left behind.

> [!TIP]
> Already using Claude Code, Codex or OpenCode? Run `khazad install --harness claude` (or `codex`, `opencode`) and ask the `sql-optimizer` agent to look at a slow query, or type `/khazad-slow` (`/khazad-autopilot` runs the whole loop to a report). It measures before it claims. On Claude Code only, the plugin marketplace is one step: `claude plugin marketplace add axelhamil/khazad` then `claude plugin install khazad@khazad` (agent and commands, no CLI install).

## Philosophy

- **Measured, never guessed.** Buffers decide (shared hit + read), because they are reproducible; time is shown but only decides when the gap is large. Same input, same verdict.
- **Real plans, real data shape.** Custom and generic plans, cold run apart from warm medians; `investigate` picks hot and cold parameters from `pg_stats` when you give none.
- **Leaves no trace.** Each unit of work is `BEGIN ... ROLLBACK` on one reserved connection. Seeds, candidate indexes and `--write` queries all vanish.
- **Local databases only.** Production, staging and cloud hosts are refused, with no override flag.
- **Speaks your ORM.** khazad captures the SQL Drizzle or Prisma really emits (N+1 loops included) and renders the winning index as a Drizzle `index()` line or a Prisma `@@index`, with your repo's own drizzle-kit or `prisma migrate diff` migration.
- **The agent proposes, khazad disposes.** The LLM may suggest anything; only a measured `keep` verdict ships, and the verdict khazad stores is the adversarial verifier's, never the proposer's.
- **Security in the same pass.** One `khazad security` reads the Drizzle code, the migrations and the catalog; the agent reports its findings on every query it reviews, never traded for speed.

## Quick start

Requires [Bun](https://bun.sh) 1.4.4 or later: the published `khazad` package is one bundled file whose shebang is `#!/usr/bin/env bun`, so Node alone cannot run it (a deliberate cost: Bun.SQL is the driver). Docker is only needed for the local PostgreSQL below.

```sh
npx khazad --help                      # or: bunx khazad --help, bun add --global khazad
```

Install script for the package plus the agent files (checks Bun, installs `khazad` globally, runs `khazad install`; the script is 22 lines, read it first, the sha256 pins it):

```sh
curl -fsSL -o install.sh \
  https://raw.githubusercontent.com/axelhamil/khazad/main/scripts/install.sh
echo "b13baf9e19b7b89281061565ed44a3b7cec0ba1cdc87d6688fcff9bb4ea1cf53  install.sh" \
  | sha256sum -c - && sh install.sh --harness claude
```

From a checkout (needs [pnpm](https://pnpm.io) too):

```sh
git clone https://github.com/axelhamil/khazad.git
cd khazad
pnpm install
(cd apps/cli && bun link)          # puts `khazad` on your PATH

docker compose up -d pg18          # PostgreSQL 18 with HypoPG, on 127.0.0.1:55418
export DATABASE_URL=postgres://postgres:khazad@localhost:55418/khazad

khazad probe
khazad explain --setup fixtures/seed-orders.sql \
  -e "SELECT * FROM orders WHERE customer_id = \$1" --params '[7]'
```

Point `DATABASE_URL` (or `--url`) at your own local database to work on real data. Without it, khazad reads `.env` then `.env.example` up to the git root. PostgreSQL 13 to 19 is supported; `CREATE EXTENSION hypopg` enables the fast hypothetical index pass.

No database is needed to lint migrations: `khazad migrations lint apps/api/drizzle` (or `drizzle.migrations` in the config) reports, per migration statement, the lock it takes, whether it rewrites the table and the safer SQL, as findings that reach `--fail-on` and `--sarif`. The same pass flags security regressions at their `file:line`: RLS disabled or no longer forced, a policy dropped and not created again, grants to `PUBLIC`, `SECURITY DEFINER` without `SET search_path`, an extension that reaches outside (`dblink`, `postgres_fdw`, `file_fdw`) and a role given `SUPERUSER` or `BYPASSRLS`:

```
$ khazad migrations lint fixtures/eval/migrations/sec-rls-disabled --fail-on any
...
## findings
rls_disabled  fixtures/eval/migrations/sec-rls-disabled/0001_drop_rls.sql:1
  documents: its policies stop applying, every role that can read it sees every row:
  keep RLS enabled
$ echo $?
1
```

## Project config

`khazad init` writes `khazad.config.ts` at the git root (never over an existing file without `--force`); `--config FILE` points at another one. It is validated on every run and an unknown key is an error (exit 2, code `config_unknown_key`):

```ts
export default {
	schemaVersion: 1,
	database: { env: "DATABASE_URL" }, // or { url: "postgres://..." }, local only
	drizzle: {
		repo: "apps/api",
		schema: ["apps/api/src/schema.ts"],
		migrations: "apps/api/drizzle",
	},
	thresholds: { statementTimeout: "30s", lockTimeout: "2s" },
	failOn: "none", // none, any, new, or rule ids
	state: { dir: ".khazad", record: false }, // see Project state below
	// verify: largest tenant scenario; security and audit --security: tenant checks
	tenantColumns: ["tenant_id"],
	security: { appRole: "app", sensitiveColumns: ["password", "token"] }, // audit --security
	seed: { source: "stats.json", scale: 1, seed: "khazad" }, // defaults of khazad seed
	// a rule alone drops its findings from --fail-on and --sarif
	ignore: [{ rule: "stale_stats" }],
};
```

A flag wins over the config, the config over the default. The URL guard still runs on the resolved URL: a literal remote URL in the file exits 2, a variable that holds one exits 3. The file is TypeScript run with your own credentials, like a `--run` snippet.

## Project state

`--record` (or `state.record: true`) appends one line per run to `.khazad/runs.jsonl`: command, rule ids, finding and statement fingerprints, verdicts, never a query or a value. `khazad baseline accept <fingerprint>|--all-current`, `list` and `prune` keep the accepted findings in `.khazad/baseline.json`, which you commit (`khazad init` prints the `.gitignore` lines that ignore the rest). `khazad diff baseline last` lists the new, fixed and worsened findings between two recorded runs (an id, `last` or `baseline`) without a database, and `--fail-on new` fails a run only on findings the baseline does not hold. Fingerprint recipe, file formats and concurrency rules: [docs/state.md](docs/state.md).

## Realistic data

Measure on data shaped like production without copying it. `khazad stats --snapshot > stats.json` keeps the planner numbers of a database (no row, and no common value unless `--with-mcv`), and `khazad seed --from-stats stats.json --scale 10 --seed khazad` prints deterministic SQL that fills a local database with the same shape. Apply it with `--setup` so it is rolled back, or with a SQL client of your own. Details: [docs/seed.md](docs/seed.md).

## Security

`khazad security` runs every security rule in one report: the Drizzle code read with the repo's own TypeScript (`sql.raw` or `sql.identifier` of a non constant, `db.execute` of a built string, concatenated SQL, the footguns below, a query missing its tenant column), the installed drizzle-orm against a CVE table, the drizzle-kit migrations (RLS disabled, policy dropped, `PUBLIC` grants, `SECURITY DEFINER` without `search_path`, `SUPERUSER` or `BYPASSRLS` roles) and the catalog of the local database, as `audit --security` reads it (`--offline` skips it). Each finding carries a CWE and a `security-severity`, so `--sarif` ranks it in code scanning and `--fail-on high` (or `critical`, `medium`, `low`) gates on it; a rule that cannot run is listed under Not checked instead of passing.

```text
$ khazad security --repo fixtures/eval/drizzle-app --offline --fail-on high
/path/to/khazad/fixtures/eval/drizzle-app: drizzle-orm 0.45.4, typescript 5.9.3, 10 files scanned, 3 migrations in fixtures/eval/drizzle-app/drizzle

## Findings
severity  at                                                               rule                          object
critical  fixtures/eval/drizzle-app/drizzle/0002_security_defects.sql:12   app_role_superuser            app
critical  fixtures/eval/drizzle-app/src/security/raw-dynamic.ts:9          sql_raw_dynamic               sql.raw(sort)
high      fixtures/eval/drizzle-app/drizzle/0002_security_defects.sql:1    rls_disabled                  notes
...
$ echo $?
1
```

`khazad report` renders a saved run with its security findings first, and `/khazad-security` hands the whole check to your agent. What is and is not checked: [SECURITY.md](SECURITY.md#what-khazad-security-checks-in-your-project).

It also catches the Drizzle footguns that lose scope silently:

| Rule | What it catches |
| --- | --- |
| `where_may_be_undefined` | `.where(and(a ? x : undefined, b ? y : undefined))`: with no filter set `and()` returns `undefined`, the where vanishes and the statement hits every row |
| `write_without_where` | `db.update(t).set(...)` or `db.delete(t)` with no `.where()` |
| `mass_assignment` | `.values(req.body)`, `.set({ ...await c.req.json() })`: a request written with no schema parse in between |
| `like_unescaped_input` | `ilike(col, \`%${term}%\`)`: the input's `%` and `_` stay wildcards |
| `limit_from_input` | `.limit(Number(req.query.limit))` with no cap |

On the planted fixtures of the bench (the migration findings of the eval app's `drizzle/` folder cut from the output):

```sh
khazad security --repo fixtures/eval/drizzle-app --path fixtures/eval/drizzle-app/src/security/lost-filter.ts \
  --path fixtures/eval/drizzle-app/src/security/mass-assignment.ts --path fixtures/eval/drizzle-app/src/security/write-without-where.ts --offline
```

```text
severity  at                                                               rule                          object
high      fixtures/eval/drizzle-app/src/security/write-without-where.ts:8  write_without_where           db.update(orders)
high      fixtures/eval/drizzle-app/src/security/lost-filter.ts:14         where_may_be_undefined        db .select() .from(orders) .where( and( filters.status ? eq(orders.status, fi...
high      fixtures/eval/drizzle-app/src/security/mass-assignment.ts:12     mass_assignment               db.insert(users).values(req.body)
```

Each finding prints its fix hint; `khazad rules <rule_id>` gives the fiche with the Drizzle fix, and `--sarif` ranks them with a `security-severity` and a CWE tag.

### Tenant isolation

Name the tenant column (`--tenant-column`, or `tenantColumns` in `khazad.config.ts`) and khazad checks both sides: the Drizzle queries that forget it, and the RLS policies that should enforce it.

```sh
khazad security --repo ./packages/db --tenant-column tenant_id
khazad audit --security --tenant-column tenant_id
```

```text
## Findings
at                                     rule                      code
src/security/tenant-missing.ts:9       tenant_predicate_missing  db.select().from(tasks).where(...)
src/security/tenant-owner-join.ts:10   tenant_predicate_missing  db.select().from(tasks).innerJoin(...)

## Security (2, no app role)
rule                      scope   finding
tenant_table_without_rls  schema  public.projects (tenant_id): a tenant table without ...
rls_policy_tenant_drift   schema  public.invoices (tenant_id; policies own_rows): no ...
```

A condition on a joined parent counts, so does a `where` on the table's `user_id` column (the signed-in user's own rows; a join on users does not) and a write on the row a query of the same table just read; a query on a view is not reported, and a query meant to cross tenants opts out with `// khazad-ignore tenant_predicate_missing` on its line or above its statement. `audit --security` also reports RLS enabled without any policy, on every table.

## Prisma

A Prisma repo (6.16 or later, with the `@prisma/adapter-pg` driver adapter) gets the same measurements. `khazad prisma-env --repo apps/api` lists the installed versions, the schema and the generated client. `khazad prisma snippet.ts --repo apps/api` records the SQL the repo's own client sends without a database, `--run` executes it on a rolled-back connection and groups repeats (N+1), and `khazad advise-index --prisma snippet.ts` prints the `@@index` line next to the DDL.

## Autopilot

`khazad autopilot` runs the whole loop in a fixed order and writes every step under `.khazad/autopilot/<run>/`, so a long audit survives an interruption: the top read statements of `pg_stat_statements`, then for each one the `investigate` dossier and the `advise-index` candidates. There it waits for the agent: the proposing agent writes `analysis.json` (indexes, a rewrite, or `no_fix`), `--resume` runs `khazad verify` on it, the read-only `sql-verifier` writes `verdict.json`, and the next `--resume` stores that verdict (one `runs.jsonl` line) and writes `report.md`. A stage already done is skipped, a failing query gets a typed `failure.json` and the others go on. `pg_stat_statements` hides the literals of a statement behind `$n`: investigate gives a `LIMIT` 10, an `OFFSET` 0 and Drizzle's hidden `on true` and `'[]'::json` back (typed by the server), so Drizzle's relational queries reach the agent; any other hidden literal fails that query with its type. khazad never applies a fix; `/khazad-autopilot` drives the agents for you.

```text
$ khazad autopilot --top 2
## Queries
statement            outcome
s1:4d31e5bf83d74f92  awaiting analysis
s1:2491e8854759eecd  awaiting analysis

$ khazad autopilot --resume     # after analysis.json, then again after verdict.json
## Queries
statement            outcome
s1:4d31e5bf83d74f92  verified: confirmed
s1:2491e8854759eecd  no fix: count over 1 % of the rows, the seq scan is the cheapest plan
report: .khazad/autopilot/2026-12-18T15-06-43-250Z/report.md
```

## What it does

| Command | Purpose |
| --- | --- |
| `khazad probe` | Server version, EXPLAIN capabilities, key settings, extensions, top tables |
| `khazad stats <table>` | Indexes and planner statistics of a table, to pick realistic parameters and spot skew |
| `khazad stats --snapshot` | The planner numbers of the tables as JSON (row estimate, null fraction, n_distinct, correlation, most common value frequencies, foreign keys), never a row; `--with-mcv` adds the values |
| `khazad seed --from-stats <file\|current>` | SQL that fills tables with data shaped like a snapshot, deterministic per `--seed`, scaled by `--scale`; run it with `--setup`, see [docs/seed.md](docs/seed.md) |
| `khazad explain` | Measure one query: cold run, warm medians, findings, plan |
| `khazad compare` | Baseline vs candidate (rewrite, index, setup) with a keep or reject verdict |
| `khazad advise-index` | Btree candidates from the plan, screened by HypoPG, measured for real, one winner |
| `khazad investigate` | One deterministic dossier: environment, tables, indexes, statistics, scenarios, findings |
| `khazad verify` | Checks a proposed fix on hot, cold and largest tenant values: same rows, no regression, generic plan, index write cost; keep or reject (the proposed verdict; the `sql-verifier` agent's verdict, stored and reported, goes in `verified`) |
| `khazad autopilot` | Resumable pipeline over the top `pg_stat_statements` reads: investigate, advise-index, the agent's proposal, verify, the `sql-verifier` verdict (the one stored), then a markdown report; `--resume` skips what is done, a failing query never stops the others |
| `khazad audit [--repo DIR]` | Index and table health: unused, duplicate, redundant, invalid, unindexed foreign keys, bloat; each as a finding with a rule id and, with `--repo`, a Drizzle fix; `--security` adds the security posture from the catalog (app role attributes and ownership, `PUBLIC` grants, `SECURITY DEFINER` functions, extensions that reach outside, secrets in plain text, tenant tables without RLS or with policies that ignore the tenant column), each finding marked schema or environment fact |
| `khazad statements` | Top of `pg_stat_statements` with the age of its counters |
| `khazad drizzle` | The SQL a Drizzle snippet emits, then explain or compare it; `--run --scale-setup` runs it at two data sizes and flags the N+1 whose query count grows with the data |
| `khazad drizzle-env` | Drizzle facts of a package: versions, driver, config, capabilities |
| `khazad drizzle-ddl` | The migration SQL the repo's own drizzle-kit generates between two schema states |
| `khazad migrations lint [dir]` | Lint drizzle-kit SQL migrations: lock, rewrite and full read of each change from a lock table traced on PostgreSQL 13 to 19, safer SQL for each finding, and security regressions (RLS disabled, policy dropped, `PUBLIC` grants, `SECURITY DEFINER` without `search_path`, outside reaching extensions, `SUPERUSER` or `BYPASSRLS` roles), no database |
| `khazad security [--repo DIR]` | Every security rule in one report: Drizzle injection routes and footguns in the code (a where that can vanish, update or delete with no where, request body written as is, unescaped LIKE input, uncapped limit), queries missing their tenant column (`--tenant-column`), drizzle-orm CVEs, migration regressions and the catalog posture (`--offline` without a database), each with its CWE and security-severity; `--fail-on high` gates on it |
| `khazad prisma` | The SQL a Prisma snippet sends through the repo's client, then explain or compare it |
| `khazad prisma-env` | Prisma facts of a package: versions, schema, generator, adapter, migrations |
| `khazad report <run.json>` | Render a saved `--json` run as a markdown report or a short PR comment (`--format pr-comment`), no database |
| `khazad rules [rule_id]` | Every finding rule id with one line, or the fiche of one: why it is slow (or a risk), how to read it, the fix, version notes, threshold |
| `khazad diff <from> <to>` | new, fixed, worsened and unchanged findings between two recorded runs (id, `last`, `baseline`); `--fail-on new` fails only on what the baseline does not hold, no database |
| `khazad baseline` | `accept <fingerprint>`, `accept --all-current`, `list`, `prune` the findings kept in `.khazad/baseline.json`, no database |
| `khazad install` | Install the `sql-optimizer` and `sql-verifier` agents and the `/khazad-*` commands for Claude Code, OpenCode or Codex (`agents install` is an alias) |
| `khazad init` | Write `khazad.config.ts` from the repo's drizzle config and compose file |

`khazad --help` is the full contract: every option, every finding threshold, the verdict rules and the exit codes.

### Drizzle

Write a snippet outside your repo and point `--repo` at the package that depends on `drizzle-orm`. khazad uses that package's own `drizzle-orm`, driver and drizzle-kit.

```ts
// /tmp/orders.ts
export default async ({ db, orm, schema }) =>
  db.select().from(schema.orders).where(orm.eq(schema.orders.customerId, 7));
```

```sh
khazad drizzle /tmp/orders.ts --repo ./packages/db --schema ./packages/db/src/schema.ts

# real execution, N+1 grouped, rolled back, call sites
khazad drizzle /tmp/orders.ts --repo ./packages/db --run

# winner as DDL and as a Drizzle index()
khazad advise-index --drizzle /tmp/orders.ts --repo ./packages/db
```

With `--run`, each statement carries its call site, the `file:line` where its `db` chain starts, in the text, the findings and `--sarif`. To map `pg_stat_statements` rows back to the code, tag queries with Drizzle's `.comment({ caller: "orders.byUser" })` (opt-in, static values only, else the entries split): `khazad statements` shows the decoded tags.

An N+1 is proven by its growth, not by a repeat: `--scale-setup` (twice or more, smallest data first, usually `khazad seed --scale N --out`) runs the snippet once per script, each rolled back, and flags `n_plus_one_scaling` on every statement whose call count grows with the data, at the file and line of the loop. A loop bounded by a constant stays silent. The snippet must read its loop size from the data.

```sh
khazad drizzle /tmp/orders-by-user.ts --repo ./packages/db --run \
  --scale-setup seed-10.sql --scale-setup seed-100.sql
# 2  10x -> 100x  packages/db/src/orders.repository.ts:12  select ... from "orders" ...
# N+1 scales with the data
```

### Prisma

Point `--repo` at the package with the Prisma schema and its generated client (Prisma 6.16+). The snippet gets the repo's own `PrismaClient`, built with a khazad driver adapter that sees every statement.

```ts
// /tmp/orders.ts
export default async ({ prisma }) => prisma.order.findMany({ where: { userId: 7 } });
```

```sh
# the exact SQL and params, no database
khazad prisma /tmp/orders.ts --repo ./packages/db --sql-only

# the repo's @prisma/adapter-pg, N+1 grouped, rolled back
khazad prisma /tmp/orders.ts --repo ./packages/db --run

# winner as @@index([userId]) and the prisma migrate diff SQL
khazad advise-index --prisma /tmp/orders.ts --repo ./packages/db
```

`--run` needs `@prisma/adapter-pg` and `pg` in the repo: khazad hands the adapter the one connection it holds inside its transaction, `$transaction` becomes a savepoint, and without the adapter the run is refused.

### With an AI agent

```sh
khazad install --harness claude     # or codex, opencode
```

This installs the `sql-optimizer` agent, which drives khazad: it measures before it claims, proposes a fix, proves it with `compare` and reports the numbers, and the read-only `sql-verifier` agent, which takes a proposal and its `khazad verify` output and tries to break it (another parameter, tenant or write pattern), then returns `confirmed`, `downgraded` or `rejected` with the measured counterexample. It also installs five commands: `/khazad-audit` (index and table health plus the slowest statements), `/khazad-pr` (the Drizzle code the branch changes, measured against the local database), `/khazad-security` (every security rule, findings confirmed at their `file:line`), `/khazad-slow` (the costliest statements, investigated one by one) and `/khazad-autopilot` (the autopilot above, driven to its report); on Codex they are skills, `$khazad-audit` and so on. Add `--dir` and `--commands-dir` to choose the folders, `--copy` to copy instead of link, `--force` to replace a file khazad did not write. The sources live in `tools/agents/`.

### As an MCP server

`apps/mcp` exposes `probe`, `investigate`, `advise-index`, `audit` and `rules` to any MCP client over stdio. Every tool is read only and rolled back, goes through the same local-only guard, and returns the `--json` envelope; no tool takes a database URL (it comes from `khazad.config.ts`, `DATABASE_URL` or `.env` of the directory the client starts the server in). Run `bun install` once, then register the server (use the absolute path of your checkout):

```sh
claude mcp add khazad -- bun /path/to/khazad/apps/mcp/src/main.ts      # Claude Code
codex mcp add khazad -- bun /path/to/khazad/apps/mcp/src/main.ts       # Codex
```

OpenCode, in `opencode.json`:

```json
{
  "mcp": {
    "khazad": {
      "type": "local",
      "command": ["bun", "/path/to/khazad/apps/mcp/src/main.ts"]
    }
  }
}
```

### In CI and scripts

`--json` prints machine output with a versioned schema, `--sarif` writes a SARIF 2.1.0 log for code scanning (uris relative to `%SRCROOT%`, the git root), and `--fail-on any` (or a list of rule ids, or a security severity such as `high`) turns findings into a failing exit code.

#### GitHub Action

`axelhamil/khazad` checks the queries of a pull request on the service Postgres of your job, uploads SARIF to code scanning, keeps one comment up to date and fails on new findings only (`--fail-on new`, against the committed baseline). It runs the khazad version it pins from npm; inputs, the fork pull request limits and a full workflow: [docs/github-action.md](docs/github-action.md).

```yaml
- uses: axelhamil/khazad@v1
  with:
    setup-command: psql "$DATABASE_URL" -f db/schema.sql
    snippets: khazad/orders-list.ts
```

In a terminal khazad draws colors, a live progress line on stderr while it measures (an amber scanner, the step and the elapsed time; `KHAZAD_REDUCED_MOTION=1` keeps the line but stills its motion), and a closing recap. Piped, in CI, with `NO_COLOR` or `TERM=dumb` it prints plain text with no escape sequence; `FORCE_COLOR=1` forces colors (never the progress line), `FORCE_COLOR=0` turns them off. `--json` and `--sarif` are never styled.

| Exit code | Meaning |
| --- | --- |
| `0` | Success, no finding matches `--fail-on` |
| `1` | A finding matches `--fail-on` |
| `2` | Usage error: unknown command, bad option, SQL khazad cannot run |
| `3` | Unsafe target: the URL guard refused the database, no connection opened |
| `4` | Database or runtime error (unreachable server, failed statement), even with `--fail-on` |

## Eval on a real app

Planted defects prove the rules fire; a real codebase shows what they miss and where they cry wolf. khazad is measured on [nextjs/saas-starter](https://github.com/nextjs/saas-starter) (MIT), cloned at a pinned commit, never vendored, seeded at mid-size SaaS scale (1,000,000 activity rows), against a set labeled by hand from its code: 18 defects (6 foreign keys without an index, 8 whole-table reads among its 13 read queries, 3 tenant tables without row level security, a drizzle-orm version inside a CVE).

```text
$ pnpm eval:real
MISS sign-in:Seq Scan on team_members (known: the Limit stops the scan after the user's row (4,242 rows, 33 pages) ...)
MISS invite-existing-invitation:Seq Scan on invitations (known: 582 pages, under SEQ_SCAN_MIN_PAGES (1,000) ...)
score: detected 16/18, falseAlarms 1 (known 1, new 0), precision 0.94
```

The one false alarm left is `tenant_predicate_missing` on the sign up invitation read by id and email from the form, kept on purpose: by shape it is a read by email that leaks across tenants. The first run had 6; reads scoped to the signed-in user (`user_id`), a write on the row just read and a scan a `LIMIT` cut short are no longer reported. CI (`eval-real.yml`, on `main` and nightly, no secret) fails on any finding the labels do not explain and on any lost detection.

The agent eval (`pnpm eval:agent`, on demand, it costs money) runs `/khazad-autopilot` in Claude Code with a pinned model on the same app and writes [precision, tokens and cost per query](docs/eval/agent-eval.md). Its first finding was a khazad gap, now closed: the autopilot investigate stage failed on every Drizzle read, whose `LIMIT $n` and normalized literals had no column to draw a value from; replayed without the agent, the 5 statements now reach the agent's proposal, 4 of them with the labeled index as the advise-index winner. Method, labels and how to reproduce: [docs/eval/real-app.md](docs/eval/real-app.md).

To reproduce: `pnpm install`, Docker running, then `pnpm eval:real` (clones into the system temp dir, or `--dir`; `--url` for your own local server).

## Safety

khazad guards against accidents in good-faith SQL and ORM code, not against adversarial input. It refuses non-local hosts, rolls back every unit of work and rejects transaction control in setups and snippets. Some effects survive a rollback by PostgreSQL design (`ANALYZE` statistics, sequences, `dblink_exec`, `COPY ... PROGRAM`). [SECURITY.md](SECURITY.md) lists exactly what is and is not guaranteed, and how to report a vulnerability.

## Docs

| Read | When you want to |
|---|---|
| `khazad --help` | every command, option, finding threshold, verdict rule and exit code: the contract |
| [docs site](https://axelhamil.github.io/khazad/) | the same docs, with each rule fiche at `rules/<rule_id>.html` |
| [SECURITY.md](SECURITY.md) | the threat model: what is guaranteed, what is not, how to report a vulnerability; what `khazad security` checks in your project |
| [known limitations](docs/known-limitations.md) | the gaps khazad knows about, each with its reason |
| [GitHub Action](docs/github-action.md) | run khazad on pull requests: inputs, SARIF, comment, fork limits |
| [real app eval](docs/eval/real-app.md) | how khazad scores on a real open-source Drizzle app: labeled set, method, misses and false alarms, agent precision and cost |
| [roadmap](docs/roadmap/ROADMAP.md) | every ticket of the roadmap is done; the gaps the real app eval found are in the known limitations or closed by KZD-34 |
| [research](docs/research/report.md) | why khazad exists and how it compares with existing tools |
| [CONTRIBUTING.md](CONTRIBUTING.md) | setup, the checks, adding a rule or a planted defect |

## Releases

Versions come from Conventional Commits through [release-please](https://github.com/googleapis/release-please). khazad stays in `0.x` until its JSON contract is stable; `khazad` is published to npm from the release workflow with trusted publishing (`RELEASING.md`).

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the checks and how to add a rule or a planted defect; `AGENTS.md` files describe the architecture folder by folder. Please follow the [code of conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE). khazad reimplements ideas from Dexter, PgHero and Postgres MCP Pro, credited in [NOTICE.md](NOTICE.md).

<sub>Why the name: Khazad-dûm, the Dwarrowdelf of Tolkien's legendarium, was delved deeper than any other hall, until the dwarves dug too greedily and too deep. khazad digs into your query plans just as deep, and unlike them puts every stone back: each run ends in a rollback.</sub>
