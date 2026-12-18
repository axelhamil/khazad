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
- **Work with AI agents.** An optimizer agent, an adversarial verifier, slash commands, a resumable pipeline that drives Claude Code or OpenCode to the report by itself, and an MCP server: `install`, `autopilot`.

https://github.com/user-attachments/assets/606a3230-e66a-4bbe-9a64-ef39df23c8bd

<sub>65 seconds, every number from a real run: <code>/khazad-autopilot</code> in a Claude Code session, the <code>sql-verifier</code> downgrading a claim, a fix kept on a real app. Reads fully muted. Video not playing? The <a href="docs/assets/khazad-intro.png">poster</a> or the <a href="https://axelhamil.github.io/khazad/demos.html">demos page</a>.</sub>

## Install in your agent

OpenCode, in `opencode.json` (updates itself, from the first release after 0.1.1):

```json
{ "plugins": ["khazad@latest"] }
```

Claude Code (then turn on auto-update in `/plugin`, **Marketplaces**):

```sh
claude plugin marketplace add axelhamil/khazad && claude plugin install khazad@khazad
```

On OpenCode the agents run on the model of the session that calls them. To give them another one, use the object form (`khazad install --harness opencode` takes the same value as `--model`):

```json
{ "plugins": [{ "package": "khazad@latest", "options": { "model": "anthropic/claude-opus-5-5#high" } }] }
```

Then ask the `sql-optimizer` agent about a slow query or type `/khazad-slow`. The plugin brings the agents, the commands and the matching `khazad` CLI; only [Bun](https://bun.sh) 1.4.4 or later is needed. From a checkout, OpenCode takes `"plugins": ["/path/to/khazad/apps/opencode-plugin"]`. Codex and manual setups use `khazad install --harness codex` (or `claude`, `opencode`).

Already ran `khazad install` there? Its files win over the OpenCode plugin, remove them first: `khazad install --harness opencode --uninstall`. Details: [docs/plugins.md](docs/plugins.md).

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

Without a plugin, the install script adds the package and the agent files in one go (22 lines, read it first, the sha256 pins it):

```sh
curl -fsSL -o install.sh \
  https://raw.githubusercontent.com/axelhamil/khazad/main/scripts/install.sh
echo "b13baf9e19b7b89281061565ed44a3b7cec0ba1cdc87d6688fcff9bb4ea1cf53  install.sh" \
  | sha256sum -c - && sh install.sh --harness claude
```

Each section below starts from a real problem planted in `fixtures/eval` (the same defects the bench checks, each next to its control), runs khazad on it from a clone of this repo and ends on the measured fix. The measurements ran on a throwaway local database with `fixtures/eval/schema.sql` and `seed.sql` applied, as the bench does; numbers will vary on yours, verdicts should not.

## Measure

**The problem.** Page 7,501 of a list looks like any other page, but `OFFSET` reads every row before it:

```sql
SELECT id, user_id, status, created_at FROM orders ORDER BY id LIMIT 20 OFFSET 150000;
```

**With khazad.** `explain` measures it and names the cause; `compare` measures the rewrite against it and checks the rows are the same:

```text
$ khazad explain --file fixtures/eval/defects/deep-offset.sql
- deep_offset: Limit [0] at .../deep-offset.sql:2 skipped_rows=150000 returned_rows=20
  OFFSET reads 150000 rows to throw them away before returning 20: keyset pagination ...
```

**The fix.** Keyset pagination, `WHERE id > 150000 ORDER BY id LIMIT 20`, proved by `compare --after-file keyset.sql --check-results`: same 20 rows, buffers 1,663 to 5.

```text
KEEP: buffers -99.7 %, time -99.8 %
```

`verify` runs the same check on hot, cold and largest tenant parameters; `investigate` builds one deterministic dossier on a query before you change anything.

## ORM code

**The problem.** This repository method reads well, and runs one query per user:

```ts
for (const userId of userIds) {
  result.set(userId, await db.select().from(orders).where(eq(orders.userId, userId)));
}
```

**With khazad.** `drizzle --run` executes your code on a rolled-back connection; `--scale-setup` runs it at two data sizes and flags the statement whose count grows, at the line that loops:

```text
$ cd fixtures/eval
$ khazad drizzle defects/n-plus-one-scaling.ts --repo drizzle-app --run \
    --setup schema.sql --scale-setup scale/users-10.sql --scale-setup scale/users-100.sql
#  count per scale  call site                                sql
2  10x -> 100x      drizzle-app/src/orders.repository.ts:12  select "id", "user_id", ...
N+1 scales with the data
```

**The fix.** One `inArray` query, rerun the same way: 100 queries become 1, and khazad prints `no statement scales with the data`.

```ts
await db.select().from(orders).where(inArray(orders.userId, userIds));
```

Prisma 6.16 or later works the same with `khazad prisma`; `--sql-only` prints the SQL with no database.

## Indexes

**The problem.** An agent guesses `CREATE INDEX ON orders (status)` for `WHERE customer_id = $1 AND status = 'refunded'`. It looks right.

**With khazad.** `compare --index` builds it for real and measures it: buffers barely move, and the plan shows why.

```text
KEEP (TIME ONLY): buffers -4.1 %, time -68.5 %
- index_filter_removes_most_rows: Bitmap Heap Scan on orders [0] removed=1797 returned=30
```

**The fix.** `advise-index` takes the candidates from the plan, screens them with HypoPG, builds each one and keeps the measured winner (with `--drizzle` or `--prisma`, the line for your schema too):

```text
$ khazad advise-index --setup fixtures/seed-orders.sql \
    -e "SELECT id, note FROM orders WHERE customer_id = \$1 AND status = 'refunded'" \
    --params '[7]'
CREATE INDEX "khazad_adv_orders_customer_id_status"
  ON "public"."orders" ("customer_id", "status")
KEEP: buffers -94.8 %, time -98.2 %
```

With a range and an `ORDER BY ... LIMIT`, the best column order depends on the data, so both are measured, with or without HypoPG: [sort before range](https://dev.to/yugabyte/esr-equality-sort-range-rule-for-yugabytedb-indexes-fi4) reads the [first rows in order](https://www.postgresql.org/docs/18/indexes-ordering.html), range first wins when the range keeps few rows. Here `amount > 9500` keeps 5 % of the tenant: 23 buffers, against 467 with the range first.

```text
$ khazad advise-index --file fixtures/eval/defects/advisor-sorted-range.sql --params '[3, 9500]'
query: SELECT id, amount, created_at FROM payments
  WHERE tenant_id = $1 AND amount > $2 ORDER BY created_at DESC LIMIT 20
CREATE INDEX "khazad_adv_payments_tenant_id_created_at_desc_amount"
  ON "public"."payments" ("tenant_id", "created_at" DESC, "amount")
KEEP: buffers -99.4 %, time -99.7 %
```

A skewed column wins on its rare values only: `--also-params` measures each candidate there too, and keeps it when no other params grow by more than 10 %. A table never vacuumed hides an index only scan's gain: the verdict then names the `VACUUM (ANALYZE)` to run first.

```text
$ khazad advise-index --setup fixtures/seed-users.sql \
    -e 'SELECT id, email FROM users WHERE city = $1' --params '["paris"]' --also-params '["lyon"]'
CREATE INDEX "khazad_adv_users_city" ON "public"."users" ("city")
KEEP: on ["lyon"], no other params grow beyond 10 %: buffers -75.9 %, time -98.3 %
```

## Health audit

**The problem.** A foreign key with no index on its column: every join and every delete on the parent scans the whole child table. Nothing fails, it is just slow.

**With khazad.** `audit` reads the catalog (here the eval schema, `fixtures/eval/schema.sql`) and lists it with unused, duplicate, redundant and invalid indexes and bloat. It proposes, never applies.

```text
$ khazad audit
## Foreign keys without a leading index on the referencing columns (1)
constraint           table          columns  references
orders_user_id_fkey  public.orders  user_id  users
```

**The fix.** The DDL khazad proposes, measured with `compare` on `SELECT id, total FROM orders WHERE user_id = $1`:

```text
CREATE INDEX ON public.orders (user_id);
KEEP: buffers -99.8 %, time -99.9 %
```

With `--repo`, each finding also gets its Drizzle fix. `statements` lists the costliest entries of `pg_stat_statements`.

## Security

**The problem.** A search endpoint with optional filters. When no filter is set, `and()` returns `undefined`, the `where` vanishes and the query returns every row, every tenant's included:

```ts
.where(and(
  filters.status ? eq(orders.status, filters.status) : undefined,
  filters.userId ? eq(orders.userId, filters.userId) : undefined,
))
```

**With khazad.** `security` reads the code with your repo's TypeScript, plus the migrations, the catalog and the installed drizzle-orm against a CVE table:

```text
$ cd fixtures/eval && khazad security --repo drizzle-app --offline \
    --path drizzle-app/src/security/lost-filter.ts \
    --path drizzle-app/src/security/lost-filter-safe.ts
severity  at                                          rule                    object
high      drizzle-app/src/security/lost-filter.ts:14  where_may_be_undefined  db .select()...
```

**The fix.** Reject an empty filter set before the query, as `lost-filter-safe.ts` does: the same run reports nothing on that file.

```ts
const condition = and(/* same filters */);
if (!condition) throw new Error("findOrders needs at least one filter");
```

Each finding carries a CWE and a severity: `--sarif` ranks it in code scanning, `--fail-on high` gates on it. A rule that cannot run is listed as not checked, never as passed. All rules: [SECURITY.md](SECURITY.md#what-khazad-security-checks-in-your-project).

Name the tenant column (`--tenant-column`, or `tenantColumns` in `khazad.config.ts`) and khazad checks both sides: the Drizzle queries that forget it, and the RLS policies that should enforce it.

```sh
khazad security --repo ./packages/db --tenant-column tenant_id
khazad audit --security --tenant-column tenant_id
```

```text
## Findings
at                                     rule                      code
src/security/tenant-missing.ts:9       tenant_predicate_missing  db.select().from(tasks)...
src/security/tenant-owner-join.ts:10   tenant_predicate_missing  db.select().from(tasks)...

## Security (2, no app role)
rule                      scope   finding
tenant_table_without_rls  schema  public.projects (tenant_id): a tenant table without ...
rls_policy_tenant_drift   schema  public.invoices (tenant_id; policies own_rows): no ...
```

A condition ANDed at the top of the `where` (never inside `or()` or `not()`) on a joined parent counts, so does one on the table's own `user_id` column (the signed-in user's own rows; a join on users does not) and a write on the row a query of the same table just read; a query on a view is not reported, and a query meant to cross tenants opts out with `// khazad-ignore tenant_predicate_missing` on its line or above its statement. `audit --security` also reports RLS enabled without any policy, on every table, and a permissive policy (`USING (true)`, a subquery not tied to the row) next to the tenant one.

## Migrations

**The problem.** drizzle-kit generates `CREATE INDEX "users_email_idx" ON "users" ...`. On a big table, that blocks every write until the index is built.

**With khazad.** `migrations lint` reads the SQL files with no database and reports the lock, the rewrite and the full read of each statement, plus security regressions such as RLS disabled:

```text
$ cd fixtures/eval && khazad migrations lint migrations/index-not-concurrent
index_not_concurrent  migrations/index-not-concurrent/0001_add_email_index.sql:1
  ShareLock on users while it reads every row: writes wait until it ends
```

**The fix.** The safer SQL it prints, run as its own step; the control folder `migrations/index-concurrent` lints with 0 findings.

```sql
CREATE INDEX CONCURRENTLY "users_email_idx" ON "users" USING btree ("email");
```

## CI

**The problem.** A pull request adds a query or a migration that is fine on a laptop and slow in production, and nobody measured it.

**With khazad.** The GitHub Action runs khazad on the pull request against the service Postgres of your job, uploads SARIF to code scanning and keeps one comment up to date. Inputs and a full workflow: [docs/github-action.md](docs/github-action.md).

```yaml
- uses: axelhamil/khazad@v1
  with:
    setup-command: psql "$DATABASE_URL" -f db/schema.sql
    snippets: khazad/orders-list.ts
```

**The fix.** Old debt does not block new work: `baseline accept` keeps known findings in a committed `.khazad/baseline.json`, and `--fail-on new` fails only on what it does not hold. `--record`, `diff` and `report` cover the same outside the Action.

| Exit code | Meaning |
| --- | --- |
| `0` | Success, no finding matches `--fail-on` |
| `1` | A finding matches `--fail-on` |
| `2` | Usage error: unknown command, bad option, SQL khazad cannot run |
| `3` | Unsafe target: the URL guard refused the database, no connection opened |
| `4` | Database or runtime error, even with `--fail-on` |

## AI agents

**The problem.** An agent sees `WHERE lower(email) = $1`, proposes `CREATE INDEX ON users (name)` and says it is faster.

**With khazad.** `verify` checks a proposal before anyone ships it: same rows, buffers, generic plan, write cost.

```text
$ khazad verify --file fixtures/eval/defects/non-sargable.sql \
    --params '["user123456@example.com"]' --index "CREATE INDEX ON users (name)"
REJECT: no scenario drops shared hit + read by the compare keep rule
```

**The fix.** The expression index, verified the same way: buffers 10,080 to 4.

```text
$ khazad verify ... --index "CREATE INDEX ON users (lower(email))"
KEEP: wins on given, no check failed on any scenario
```

The [plugin](#install-in-your-agent), or `khazad install --harness codex` (or `claude`, `opencode`), installs this loop for your agent: `sql-optimizer` measures and proposes, `sql-verifier` is read only and tries to break the proposal, and the stored verdict is the verifier's. Five commands come with them: `/khazad-audit`, `/khazad-pr`, `/khazad-security`, `/khazad-slow` and `/khazad-autopilot` (skills named `$khazad-audit` and so on on Codex). `apps/mcp` also exposes `probe`, `investigate`, `advise-index`, `audit` and `rules` to any MCP client over stdio, read only:

```sh
claude mcp add khazad -- bun /path/to/khazad/apps/mcp/src/main.ts    # or: codex mcp add
```

## Autopilot

**The problem.** A real app, [nextjs/saas-starter](https://github.com/nextjs/saas-starter), seeded at mid-size SaaS scale: its 5 costliest statements are team and activity lookups that read the whole table. Which index fixes each one, and does it hold on the parameters nobody tried?

**With khazad.** `khazad autopilot` runs a fixed pipeline on the top statements and hands each judgment to an agent:

1. **statements**: the top reads of `pg_stat_statements`
2. **investigate**: one dossier per statement, hot and cold parameters from `pg_stats`
3. **advise-index**: the measured index candidates, on the hot and the cold parameters
4. **propose**: `sql-optimizer` answers `analysis.json`: indexes, a rewrite or `no_fix`
5. **verify**: khazad runs `verify` on the proposal
6. **verdict**: the read-only `sql-verifier` answers `verdict.json`, then khazad writes `report.md`

Every step lands under `.khazad/autopilot/<run>/`, so `khazad autopilot --resume` continues after each hook, skips what is done and retries what failed. khazad never applies a fix.

**One command.** With `claude` (or `opencode`) on your PATH and the agents installed (`khazad install --harness claude`), `khazad autopilot` asks the agent itself at each hook: it spawns the CLI headless with the installed agent, `khazad` as its only shell command and no tool that writes a file, validates the JSON answer, writes the file and goes on to the report. The progress line shows the query, the hook, the agent and the seconds it has been thinking; the tokens and cost the CLI reported land in `report.md`. A real run on the seeded `users` table, 105 s of agent time in all:

```text
$ khazad autopilot --top 3 --agent claude --model sonnet
agent: claude sonnet, 5 calls, $0.52

## Queries
statement            outcome
s1:4d31e5bf83d74f92  verified: downgraded
s1:2491e8854759eecd  verified: confirmed
s1:37f2c3bf8d616a02  no fix: Unfiltered exact count(*) on users (200000 rows): a Seq Scan at 7.506 ms ...
report: .khazad/autopilot/2026-12-18T20-54-51-759Z/report.md
```

`--agent auto` (the default) takes `claude`, else `opencode`; `--agent none`, no agent CLI on PATH, or a run from inside a Claude Code, Codex or OpenCode session stops at the first missing file and names the ways on. Codex is not driven headless: `codex exec` cannot pick an installed agent and its sandbox refuses the database socket, so on Codex use the `$khazad-autopilot` skill.

https://github.com/user-attachments/assets/cb7cfa1d-13e9-4574-94bb-3405a478447c

<sub>Video not playing? The <a href="docs/assets/autopilot-cli.png">final frame</a> or the <a href="https://axelhamil.github.io/khazad/demos.html#autopilot-in-the-terminal">demos page</a>.</sub>

**In your agent.** With the plugin or `khazad install --harness claude`, `/khazad-autopilot 5`: the session runs `khazad autopilot --agent none`, hands each dossier to `sql-optimizer`, writes its proposal, resumes, hands each `verify.json` to `sql-verifier`, writes its verdict unchanged and resumes to the report. The agent eval runs exactly that on saas-starter (`pnpm eval:agent --model claude-sonnet-5-5 --top 5`); last run, Claude Code with Sonnet:

| Query | Proposal | `verify` | `sql-verifier` | Label |
| --- | --- | --- | --- | --- |
| get-activity-logs | `activity_logs (user_id, "timestamp" DESC)` | keep | confirmed | right |
| checkout-user-team | `team_members (user_id)` | keep | confirmed | right |
| get-user-with-team | `team_members (user_id)` | keep | confirmed | right |
| invite-existing-member | `team_members (team_id)` | keep | confirmed | missed |
| get-team-for-user | `team_members (team_id, user_id)` | keep | rejected | not judged |

**The fix.** `CREATE INDEX ON activity_logs (user_id, "timestamp" DESC)` for the activity feed: buffers 9,864.5 (median) to 14 on the hot user in `verify`, and the verifier's attacks (absent user, largest tenant, a huge `LIMIT`, a `NULL` id) kept the same rows.

Not everything passed. `verify` kept `team_members (team_id, user_id)` for get-team-for-user (buffers 3,303 to 628), but the verifier tried the user with the most memberships, a scenario `verify` had not run, found the rows came back in another order and rejected it: that verdict is the one stored. `invite-existing-member` was confirmed on `team_members (team_id)` where the hand label wants `user_id` first, a miss. Precision 0.75 (3 of the 4 kept), 531,495 tokens and $0.34 per query: [agent-eval.md](docs/eval/agent-eval.md).

Here is that loop in a real Claude Code session (Sonnet, one run on the seeded `users` table, idle waiting cut): `sql-optimizer` proposes an index per statement, `verify` keeps all three, then `sql-verifier` downgrades the `score` index (its 99.7 % buffer drop needs an index-only scan; without one the gain is 9.8 %, under the keep rule), confirms the `city` index and downgrades it for the `LIMIT` query (+10.2 % buffers under a generic plan with a huge `LIMIT`).

https://github.com/user-attachments/assets/f5d78c2e-cdbb-43c5-acae-58ffdb69cf2b

<sub>Video not playing? The <a href="docs/assets/autopilot-agent.png">final frame</a> or the <a href="https://axelhamil.github.io/khazad/demos.html#autopilot-in-claude-code">demos page</a>.</sub>

On Codex the same loop is the `$khazad-autopilot` skill; on OpenCode, the `/khazad-autopilot` command. The first comes from `khazad install --harness codex`, the second from the OpenCode plugin.

## Config and realistic data

`khazad init` writes a `khazad.config.ts` at the git root from your drizzle config and compose file: the database variable, the Drizzle repo and migrations, timeouts, `failOn`, tenant columns, security settings and ignored rules. A flag wins over the config, the config over the default, and an unknown key is an error.

To measure on data shaped like production without copying it, `khazad stats --snapshot > stats.json` keeps the planner numbers of a database (never a row), and `khazad seed --from-stats stats.json --scale 10` prints deterministic SQL that recreates that shape. Details: [docs/seed.md](docs/seed.md), [docs/state.md](docs/state.md).

## Eval on a real app

Planted defects prove the rules fire; a real codebase shows what they miss and where they cry wolf. khazad is measured on [nextjs/saas-starter](https://github.com/nextjs/saas-starter) (MIT), cloned at a pinned commit, never vendored, seeded at mid-size SaaS scale (1,000,000 activity rows), against a set labeled by hand from its code: 18 defects (6 foreign keys without an index, 8 whole-table reads among its 13 read queries, 3 tenant tables without row level security, a drizzle-orm version inside a CVE).

```text
$ pnpm eval:real
MISS sign-in:Seq Scan on team_members
  (known: the Limit stops the scan after the user's row (4,242 rows, 33 pages) ...)
MISS invite-existing-invitation:Seq Scan on invitations
  (known: 582 pages, under SEQ_SCAN_MIN_PAGES (1,000) ...)
score: detected 16/18, falseAlarms 1 (known 1, new 0), precision 0.94
```

The one false alarm left is `tenant_predicate_missing` on the sign up invitation read by id and email from the form, kept on purpose: by shape it is a read by email that leaks across tenants. The first run had 6; reads scoped to the signed-in user (`user_id`), a write on the row just read and a scan a `LIMIT` cut short are no longer reported. CI (`eval-real.yml`, on `main` and nightly, no secret) fails on any finding the labels do not explain and on any lost detection.

The agent eval (`pnpm eval:agent`, on demand, it costs money) runs `/khazad-autopilot` in Claude Code with a pinned model on the same app. Last run, `claude-sonnet-5-5`: 5/5 statements got a proposal, `sql-verifier` rejected one (not judged), and 3 of the 4 kept match the labels, so precision 0.75; the miss is `invite-existing-member`, kept on `team_members (team_id)` where the label wants `user_id` first. It cost 531,495 tokens and $0.34 per query ([results](docs/eval/agent-eval.md)). Method, labels and how to reproduce: [docs/eval/real-app.md](docs/eval/real-app.md).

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
| `advise-index` | Candidate indexes screened by HypoPG, measured for real on each param set, one winner |
| `autopilot` | Resumable pipeline from the top statements to a verified report, asking Claude Code or OpenCode at each hook |
| `audit` | Index and table health; `--security` adds the catalog posture |
| `statements` | Top of `pg_stat_statements` with the age of its counters, khazad's own statements left out |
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
| `install` | The agents and slash commands for Claude Code, Codex or OpenCode; `--uninstall` removes them |
| `init` | Write `khazad.config.ts` from the repo |

`khazad --help` is the full contract: every option, finding threshold, verdict rule and exit code.

## Docs

| Read | When you want |
| --- | --- |
| `khazad --help` | every command, option, threshold and exit code |
| [docs site](https://axelhamil.github.io/khazad/) | the same docs, with a page per rule |
| [SECURITY.md](SECURITY.md) | the threat model and how to report a vulnerability |
| [known limitations](docs/known-limitations.md) | the gaps khazad knows about, with their reason |
| [plugins](docs/plugins.md) | OpenCode and Claude Code plugins: updates, checkout form, switching from `khazad install` |
| [GitHub Action](docs/github-action.md) | inputs, SARIF, the PR comment, fork limits |
| [real app eval](docs/eval/real-app.md) | how khazad scores on a real open-source Drizzle app: misses, false alarms, agent precision 0.75 |
| [roadmap](docs/roadmap/ROADMAP.md) | every ticket is done, the last one KZD-39 (`advise-index` also tries the sort column before the range); the gaps the real app eval found are in the known limitations or closed by KZD-34 |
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
