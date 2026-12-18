<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <img src="docs/assets/hero-light.svg" alt="khazad: the pillared hall of a dwarf kingdom drawn in fine lines, rows of pillars receding under ribbed vaults that branch like a B-tree index from root to leaves, a stair descending into the deep toward a doorway where a single lantern glows" width="100%">
  </picture>
</p>

<h3 align="center">Speak, friend, and EXPLAIN.</h3>

<p align="center">Measure, audit and secure PostgreSQL from your SQL and your ORM code, on a local database, with numbers instead of guesses. Real <code>EXPLAIN ANALYZE</code> plans, Drizzle and Prisma read down to the line, security checks on code, migrations and catalog, every change rolled back. Built for AI agents, fine by hand.</p>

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

khazad is a CLI for developers and their AI agents who want proof before they touch a PostgreSQL schema or query: it runs everything for real on a local database and rolls it all back.

## What it does

- **Measure a query or a fix.** Cold and warm runs, buffers, plan, keep or reject: `explain`, `compare`, `verify`, `investigate`.
- **Read your ORM code.** The SQL Drizzle or Prisma really sends, N+1 that grows with the data, each at its `file:line`: `drizzle`, `prisma`.
- **Find and prove indexes.** Candidates from the plan, screened by HypoPG, built and measured for real: `advise-index`.
- **Audit database health.** Unused, duplicate, redundant and invalid indexes, unindexed foreign keys, bloat: `audit`, `statements`.
- **Check security.** Injection routes and footguns in Drizzle code, migrations, the catalog, tenant and RLS gaps, drizzle-orm CVEs: `security`.
- **Lint migrations.** The lock each change takes, table rewrites, the safer SQL, no database: `migrations lint`.
- **Gate CI.** A GitHub Action, SARIF for code scanning, a PR comment, a baseline so only new findings fail: `diff`, `baseline`, `report`, `--fail-on`.
- **Work with AI agents.** An optimizer agent, an adversarial verifier, slash commands, a resumable pipeline and an MCP server: `install`, `autopilot`.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/demo.png">
    <img src="docs/assets/demo.gif" alt="A 60 second terminal tour of khazad in three scenes. One: khazad drizzle --run at two data scales flags an N+1 whose query count grows 10x to 100x, located at api/src/orders.repository.ts line 12. Two: khazad security reports, by severity, a superuser app role from the catalog, sql.raw of request input at api/src/orders.sort.ts line 9, RLS disabled in a migration and a drizzle-orm version with a known CVE. Three: khazad advise-index builds three candidate indexes for real under a live progress line and ends on the winner, (customer_id, status), with a green KEEP badge: buffers -94.4 %, time -97.7 %." width="100%">
  </picture>
</p>

> [!TIP]
> Already using Claude Code, Codex or OpenCode? Run `khazad install --harness claude` (or `codex`, `opencode`), then ask the `sql-optimizer` agent about a slow query or type `/khazad-slow`. On Claude Code the plugin works too: `claude plugin marketplace add axelhamil/khazad`, then `claude plugin install khazad@khazad`.

## Quick start

You need [Bun](https://bun.sh) 1.4.4 or later (the published package is one Bun script) and a local PostgreSQL 13 to 19. khazad refuses any other host.

```sh
docker run -d --name khazad-pg -p 127.0.0.1:5432:5432 \
  -e POSTGRES_PASSWORD=khazad postgres:18
export DATABASE_URL=postgres://postgres:khazad@localhost:5432/postgres

npx khazad probe        # or bunx khazad, or bun add --global khazad
npx khazad explain -e "SELECT * FROM pg_class WHERE relname = \$1" --params '["pg_type"]'
```

`--url` or a `DATABASE_URL` in `.env` works too. `CREATE EXTENSION hypopg` adds the fast hypothetical index pass; the repo's `docker compose up -d pg18` ships PostgreSQL 18 with HypoPG on port 55418.

The install script adds the package and the agent files in one go (22 lines, read it first, the sha256 pins it):

```sh
curl -fsSL -o install.sh \
  https://raw.githubusercontent.com/axelhamil/khazad/main/scripts/install.sh
echo "b13baf9e19b7b89281061565ed44a3b7cec0ba1cdc87d6688fcff9bb4ea1cf53  install.sh" \
  | sha256sum -c - && sh install.sh --harness claude
```

The examples below run from a clone of this repo, on its fixtures.

## Measure

`explain` measures one query: a cold run, the median of the warm runs, findings and the plan. `compare` measures a candidate (a rewrite, an index, a setup) against it and gives a verdict. Buffers decide, because they are reproducible.

```sh
khazad compare --setup fixtures/seed-orders.sql \
  -e "SELECT * FROM orders WHERE customer_id = \$1" --params '[7]' \
  --index "CREATE INDEX ON orders (customer_id)"
```

```text
## Before / after
metric              before    after     delta
execution (median)  0.686 ms  0.170 ms  -75.2 %
buffers hit+read    616       377       -38.8 %
rows                595       595       same

## Verdict
KEEP: buffers -38.8 %, time -75.2 %
rule: shared hit + read drop >= 10 %
```

`verify` checks a proposed fix on hot, cold and largest tenant parameters: same rows, no regression, a sane generic plan and the write cost of the index. `investigate` builds one deterministic dossier (tables, statistics, scenarios, findings) before you change anything.

## ORM code

Write a snippet outside your app and point `--repo` at the package that depends on `drizzle-orm`. khazad uses that package's own drizzle-orm, driver and drizzle-kit.

```ts
// /tmp/orders.ts
export default async ({ db, orm, schema }) =>
  db.select().from(schema.orders).where(orm.eq(schema.orders.customerId, 7));
```

`--sql-only` prints the SQL with no database, `--run` executes the snippet on a rolled-back connection, groups repeated statements and stamps each with the `file:line` where its `db` chain starts. An N+1 is proven by its growth: `--scale-setup`, given twice or more, runs the snippet at each data size and flags the statements whose count grows.

```sh
cd fixtures/eval
khazad drizzle defects/n-plus-one-scaling.ts --repo drizzle-app --run \
  --setup schema.sql --scale-setup scale/users-10.sql --scale-setup scale/users-100.sql
```

```text
## Scaling
#  count per scale  call site                                sql
1  1x -> 1x         defects/n-plus-one-scaling.ts:5          select id from scale_users
2  10x -> 100x      drizzle-app/src/orders.repository.ts:12  select "id", "user_id", ...
N+1 scales with the data: select "id", "user_id", "status", "total", "created_at" fro…
```

Prisma 6.16 or later works the same way with `khazad prisma` and the repo's `@prisma/adapter-pg`. `drizzle-env` and `prisma-env` print what khazad found in a package, `drizzle-ddl` the migration the repo's drizzle-kit would generate.

## Indexes

`advise-index` takes the candidates the plan suggests, keeps those the planner would use under HypoPG, builds each one for real, measures it and names one winner. With `--drizzle` or `--prisma` it also prints the line to add to your schema.

```sh
khazad advise-index --setup fixtures/seed-orders.sql \
  -e "SELECT id, note FROM orders WHERE customer_id = \$1 AND status = 'refunded'" \
  --params '[7]'
```

```text
## Winner
CREATE INDEX "khazad_adv_orders_customer_id_status"
  ON "public"."orders" ("customer_id", "status")
KEEP: buffers -94.8 %, time -98.2 %
```

## Health audit

`audit` reads the catalog and proposes, never applies. With `--repo` each finding gets its Drizzle fix. `statements` lists the costliest entries of `pg_stat_statements`. Here on the eval fixture schema (`fixtures/eval/schema.sql`):

```text
$ khazad audit
## Duplicate indexes (same columns, opclasses, predicate, expressions) (1)
index                duplicate of         table     size
accounts_handle_idx  accounts_handle_key  accounts  8.0 kB

## Redundant indexes (key columns a strict prefix of another index) (1)
index                 covered by                       table     size
invoices_user_id_idx  invoices_user_id_created_at_idx  invoices  600.0 kB

## Invalid indexes (1)
index             table
tokens_value_idx  tokens
```

## Security

`security` runs every security rule in one report: Drizzle code read with the repo's own TypeScript, the installed drizzle-orm against a CVE table, the drizzle-kit migrations and the catalog of the local database (`--offline` skips it). Each finding has a CWE and a severity, so `--sarif` ranks it in code scanning and `--fail-on high` gates on it. A rule that cannot run is listed as not checked, never as passed.

```sh
cd fixtures/eval
khazad security --repo drizzle-app --offline --fail-on high \
  --path drizzle-app/src/security/raw-dynamic.ts \
  --path drizzle-app/src/security/mass-assignment.ts \
  --migrations migrations/sec-rls-disabled
```

```text
## Findings
severity  at                                               rule             object
critical  drizzle-app/src/security/raw-dynamic.ts:9        sql_raw_dynamic  sql.raw(sort)
high      migrations/sec-rls-disabled/0001_drop_rls.sql:1  rls_disabled     documents
high      drizzle-app/src/security/mass-assignment.ts:12   mass_assignment  db.insert(...)
```

It also catches the Drizzle footguns that lose scope silently: a `.where(and(...))` whose conditions can all be `undefined`, an update or delete with no `.where()`, a request body written as is, unescaped `LIKE` input and an uncapped `.limit()`. With `--tenant-column tenant_id` it reports queries that forget the tenant and tenant tables whose RLS does not enforce it. The full list is in [SECURITY.md](SECURITY.md#what-khazad-security-checks-in-your-project).

## Migrations

`migrations lint` reads drizzle-kit SQL migrations with no database. For each statement it reports the lock, whether the table is rewritten or fully read, and the safer SQL, from a lock table traced on PostgreSQL 13 to 19. The same pass flags security regressions such as RLS disabled or a grant to `PUBLIC`.

```text
$ cd fixtures/eval && khazad migrations lint migrations/index-not-concurrent
## findings
index_not_concurrent  migrations/index-not-concurrent/0001_add_email_index.sql:1
  ShareLock on users while it reads every row: writes wait until it ends
    CREATE INDEX CONCURRENTLY "users_email_idx" ON "users" USING btree ("email");
```

## CI

`--json` prints a versioned schema, `--sarif` writes SARIF 2.1.0 for code scanning, and `--fail-on` turns findings into exit code 1 (`any`, rule ids, a severity, or `new`). With `--record`, each run lands in `.khazad/runs.jsonl`; `baseline accept` keeps known findings in a committed `.khazad/baseline.json`, `diff` compares two runs, and `--fail-on new` fails only on what the baseline does not hold. `report` turns a saved `--json` run into a markdown report or a PR comment.

The GitHub Action does all of it on a pull request, against the service Postgres of your job: SARIF upload, one comment kept up to date, failure on new findings only. Inputs and a full workflow: [docs/github-action.md](docs/github-action.md).

```yaml
- uses: axelhamil/khazad@v1
  with:
    setup-command: psql "$DATABASE_URL" -f db/schema.sql
    snippets: khazad/orders-list.ts
```

| Exit code | Meaning |
| --- | --- |
| `0` | Success, no finding matches `--fail-on` |
| `1` | A finding matches `--fail-on` |
| `2` | Usage error: unknown command, bad option, SQL khazad cannot run |
| `3` | Unsafe target: the URL guard refused the database, no connection opened |
| `4` | Database or runtime error, even with `--fail-on` |

## AI agents

```sh
khazad install --harness claude     # or codex, opencode
```

This installs two agents. `sql-optimizer` drives khazad: it measures before it claims, proposes a fix and proves it with `compare`. `sql-verifier` is read only and tries to break that fix on other parameters, tenants or write patterns; its verdict is the one khazad stores. Five commands come with them: `/khazad-audit`, `/khazad-pr`, `/khazad-security`, `/khazad-slow` and `/khazad-autopilot` (skills named `$khazad-audit` and so on on Codex).

`khazad autopilot` runs the whole loop on the top statements of `pg_stat_statements`: investigate, advise-index, the agent's proposal, `verify`, the verifier's verdict, then a markdown report. Every step is written under `.khazad/autopilot/`, so `--resume` picks up where it stopped. The literals `pg_stat_statements` hides behind `$n` are derived back (`LIMIT`, `OFFSET`, Drizzle's relational queries), any other one fails that query with its type. khazad never applies a fix.

`apps/mcp` exposes `probe`, `investigate`, `advise-index`, `audit` and `rules` to any MCP client over stdio, read only and behind the same local-only guard:

```sh
claude mcp add khazad -- bun /path/to/khazad/apps/mcp/src/main.ts    # or: codex mcp add
```

## Config and realistic data

`khazad init` writes a `khazad.config.ts` at the git root from your drizzle config and compose file: the database variable, the Drizzle repo and migrations, timeouts, `failOn`, tenant columns, security settings and ignored rules. A flag wins over the config, the config over the default, and an unknown key is an error.

To measure on data shaped like production without copying it, `khazad stats --snapshot > stats.json` keeps the planner numbers of a database (never a row), and `khazad seed --from-stats stats.json --scale 10` prints deterministic SQL that recreates that shape. Details: [docs/seed.md](docs/seed.md), [docs/state.md](docs/state.md).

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

- **Rollback only.** Every unit of work is `BEGIN ... ROLLBACK` on one reserved connection: seeds, candidate indexes and `--write` queries all vanish.
- **Local only.** Production, staging and cloud hosts are refused, with no override flag.
- **Honest limits.** khazad guards against accidents in good-faith SQL and ORM code, not adversarial input. Some effects survive a rollback by PostgreSQL design (`ANALYZE` statistics, sequences, `dblink_exec`). [SECURITY.md](SECURITY.md) lists what is and is not guaranteed.

## Commands

| Command | What it does |
| --- | --- |
| `probe` | Server version, EXPLAIN capabilities, settings, extensions, top tables |
| `stats` | Planner statistics of a table; `--snapshot` for every table as JSON |
| `seed` | Deterministic SQL that fills tables in the shape of a snapshot |
| `explain` | One query measured: cold run, warm medians, findings, plan |
| `compare` | Baseline against a rewrite, index or setup, with a keep or reject verdict |
| `verify` | A proposed fix checked on hot, cold and largest tenant values |
| `investigate` | One deterministic dossier on a query before any change |
| `advise-index` | Candidate indexes screened by HypoPG, measured for real, one winner |
| `autopilot` | Resumable pipeline from the top statements to a verified report |
| `audit` | Index and table health; `--security` adds the catalog posture |
| `statements` | Top of `pg_stat_statements` with the age of its counters |
| `drizzle` | The SQL a Drizzle snippet sends, explained or compared; N+1 by scale |
| `drizzle-env` | Drizzle facts of a package: versions, driver, config |
| `drizzle-ddl` | The migration SQL the repo's drizzle-kit generates |
| `prisma` | The SQL a Prisma snippet sends, explained or compared |
| `prisma-env` | Prisma facts of a package: versions, schema, adapter |
| `security` | Every security rule: code, migrations, catalog, CVEs |
| `migrations lint` | Locks, rewrites and security regressions of migrations, no database |
| `report` | A saved `--json` run as a markdown report or a PR comment |
| `rules` | Every rule id, or the fiche of one: why, how to read it, the fix |
| `diff` | New, fixed and worsened findings between two recorded runs |
| `baseline` | Accept, list and prune the findings in `.khazad/baseline.json` |
| `install` | The agents and slash commands for Claude Code, Codex or OpenCode |
| `init` | Write `khazad.config.ts` from the repo |

`khazad --help` is the full contract: every option, finding threshold, verdict rule and exit code.

## Docs

| Read | When you want |
| --- | --- |
| `khazad --help` | every command, option, threshold and exit code |
| [docs site](https://axelhamil.github.io/khazad/) | the same docs, with a page per rule |
| [SECURITY.md](SECURITY.md) | the threat model and how to report a vulnerability |
| [known limitations](docs/known-limitations.md) | the gaps khazad knows about, with their reason |
| [GitHub Action](docs/github-action.md) | inputs, SARIF, the PR comment, fork limits |
| [real app eval](docs/eval/real-app.md) | how khazad scores on a real open-source Drizzle app: misses, false alarms, agent precision |
| [roadmap](docs/roadmap/ROADMAP.md) | every ticket is done; the gaps the real app eval found are in the known limitations or closed by KZD-34 |
| [research](docs/research/report.md) | why khazad exists and how it compares with other tools |
| [CONTRIBUTING.md](CONTRIBUTING.md) | setup, the checks, adding a rule or a planted defect |

## Philosophy

- **Measured, never guessed.** Buffers decide; time only counts when the gap is large. Same input, same verdict.
- **Real plans, real data shape.** Custom and generic plans, cold apart from warm, hot and cold parameters from `pg_stats`.
- **Leaves no trace.** Everything it builds is rolled back.
- **Speaks your ORM.** It reads the SQL your code really sends and answers in your schema's syntax.
- **The agent proposes, khazad disposes.** An LLM may suggest anything; only a measured `keep` ships, and the stored verdict is the verifier's.

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the checks and how to add a rule or a planted defect; `AGENTS.md` files describe the architecture folder by folder. Please follow the [code of conduct](CODE_OF_CONDUCT.md). Versions come from Conventional Commits through release-please; khazad stays in `0.x` until its JSON contract is stable ([RELEASING.md](RELEASING.md)).

## License

[MIT](LICENSE). khazad reimplements ideas from Dexter, PgHero and Postgres MCP Pro, credited in [NOTICE.md](NOTICE.md).

<sub>Why the name: Khazad-dûm, the Dwarrowdelf of Tolkien's legendarium, was delved deeper than any other hall, until the dwarves dug too greedily and too deep. khazad digs into your query plans just as deep, and unlike them puts every stone back: each run ends in a rollback.</sub>
