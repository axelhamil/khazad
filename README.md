# khazad

[![CI](https://github.com/axelhamil/khazad/actions/workflows/ci.yml/badge.svg)](https://github.com/axelhamil/khazad/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Measure and optimize PostgreSQL queries on a local database, with numbers instead of guesses. khazad runs real `EXPLAIN ANALYZE` plans, compares candidate indexes and rewrites on buffers, and always rolls back. It is built to be driven by an AI agent (Claude Code, Codex, OpenCode) and works just as well by hand.

```text
$ khazad advise-index --setup fixtures/seed-orders.sql \
    -e "SELECT id, note FROM orders WHERE customer_id = \$1 AND status = 'refunded'" --params '[7]'

## Tried
index                                                         verdict           buffers
CREATE INDEX ... ON "public"."orders" ("customer_id")           keep              -38.8 %
CREATE INDEX ... ON "public"."orders" ("customer_id", "status") keep              -94.8 %
CREATE INDEX ... ON "public"."orders" ("status")                keep (time only)  -4.1 %

## Winner
CREATE INDEX "khazad_adv_orders_customer_id_status" ON "public"."orders" ("customer_id", "status")
KEEP: buffers -94.8 %, time -96.4 %
```

Every candidate was created for real, measured, then rolled back. Nothing was left behind in the database.

## Why

When asked to speed up a query, a coding agent usually adds an index that looks right and calls it done. khazad replaces that guess with a measurement:

- **Deterministic verdicts.** Buffers decide (shared hit + read), because they are reproducible; time is shown but only decides when the gap is large. Same input, same verdict.
- **Real plans, real data shape.** Custom and generic plans, cold run apart from warm medians; `investigate` picks hot and cold parameters from `pg_stats` when you give none.
- **Never commits.** Each unit of work is `BEGIN ... ROLLBACK` on one reserved connection. Seeds, candidate indexes and `--write` queries all vanish.
- **Local databases only.** Production, staging and cloud hosts are refused, with no override flag.
- **Drizzle aware.** khazad captures the SQL Drizzle really emits (including N+1 loops at runtime) and renders the winning index as a Drizzle `index()` line and the repo's own drizzle-kit migration.

## Quick start

Requires [Bun](https://bun.sh) 1.4.4 or later, [pnpm](https://pnpm.io) and Docker. khazad is not published on npm yet: run it from a checkout.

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

## What it does

| Command | Purpose |
| --- | --- |
| `khazad probe` | Server version, EXPLAIN capabilities, key settings, extensions, top tables |
| `khazad stats <table>` | Indexes and planner statistics of a table, to pick realistic parameters and spot skew |
| `khazad explain` | Measure one query: cold run, warm medians, findings, plan |
| `khazad compare` | Baseline vs candidate (rewrite, index, setup) with a keep or reject verdict |
| `khazad advise-index` | Btree candidates from the plan, screened by HypoPG, measured for real, one winner |
| `khazad investigate` | One deterministic dossier: environment, tables, indexes, statistics, scenarios, findings |
| `khazad audit` | Index and table health: unused, duplicate, redundant, invalid, unindexed foreign keys, bloat |
| `khazad statements` | Top of `pg_stat_statements` with the age of its counters |
| `khazad drizzle` | The SQL a Drizzle snippet emits, then explain or compare it |
| `khazad drizzle-env` | Drizzle facts of a package: versions, driver, config, capabilities |
| `khazad drizzle-ddl` | The migration SQL the repo's own drizzle-kit generates between two schema states |
| `khazad agents install` | Install the `sql-optimizer` agent for Claude Code, OpenCode or Codex |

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
khazad drizzle /tmp/orders.ts --repo ./packages/db --run          # real execution, N+1 grouped, rolled back
khazad advise-index --drizzle /tmp/orders.ts --repo ./packages/db   # winner as DDL and as a Drizzle index()
```

### With an AI agent

```sh
khazad agents install --harness claude     # or codex, opencode
```

This installs the `sql-optimizer` agent, which drives khazad: it measures before it claims, proposes a fix, proves it with `compare` and reports the numbers. The agent sources live in `tools/agents/`.

### In CI and scripts

`--json` prints machine output with a versioned schema, `--sarif` writes a SARIF 2.1.0 log for code scanning, and `--fail-on any` (or a list of rule ids) turns findings into a failing exit code.

| Exit code | Meaning |
| --- | --- |
| `0` | Success, no finding matches `--fail-on` |
| `1` | A finding matches `--fail-on` |
| `2` | Usage error: unknown command, bad option, SQL khazad cannot run |
| `3` | Unsafe target: the URL guard refused the database, no connection opened |
| `4` | Database or runtime error (unreachable server, failed statement), even with `--fail-on` |

## Safety

khazad guards against accidents in good-faith SQL and ORM code, not against adversarial input. It refuses non-local hosts, rolls back every unit of work and rejects transaction control in setups and snippets. Some effects survive a rollback by PostgreSQL design (`ANALYZE` statistics, sequences, `dblink_exec`, `COPY ... PROGRAM`). [SECURITY.md](SECURITY.md) lists exactly what is and is not guaranteed, and how to report a vulnerability.

## Status

khazad is pre-1.0 and its JSON contract may still change. Next on the [roadmap](docs/roadmap/ROADMAP.md): project config and baseline, a rule catalog, a deterministic `verify`, a GitHub Action, npm publishing, an MCP server and more detection (migrations, security, N+1 by data scale). Prisma support is planned.

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the checks and how to add a rule or a planted defect; `AGENTS.md` files describe the architecture folder by folder. Please follow the [code of conduct](CODE_OF_CONDUCT.md).

## Credits and license

khazad reimplements ideas from Dexter, PgHero and Postgres MCP Pro; see [NOTICE.md](NOTICE.md). Released under the [MIT License](LICENSE).
