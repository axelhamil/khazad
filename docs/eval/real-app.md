# Eval on a real app

The bench (`pnpm bench:run`) proves khazad on defects planted in fixtures. Planted fixtures cannot show the false alarms and misses a real codebase brings, so khazad is also measured on one real open-source Drizzle app, against a set labeled by hand, and an end to end agent run measures what a user of `/khazad-autopilot` gets.

## The app

[nextjs/saas-starter](https://github.com/nextjs/saas-starter) at commit `6e33e58b1e553a41fe22e6b941a7229a002de361`, MIT license (Vercel): Next.js, Drizzle 0.43.1 on `postgres` (postgres-js), 5 tables, 13 read queries, 1 drizzle-kit migration.

- Why this one: a real production template many SaaS start from, permissive license, a pnpm lockfile that pins every dependency, and small enough that every query can be labeled by reading it.
- Never copied: `bench/real-app.ts` clones the pinned commit (`git fetch --depth 1 <sha>`, HEAD checked), installs with `pnpm install --frozen-lockfile --ignore-scripts`, applies the app's own migrations in journal order. The commit is a constant; moving it means labeling again.
- Data: the app ships a seed that needs Stripe, so `fixtures/real-app/seed.sql` fills its tables at the scale of a mid-size SaaS (200,000 users, 50,000 teams, 220,000 memberships, 1,000,000 activity rows, 50,000 invitations), deterministic (`setseed`), then `ANALYZE` from a new connection.
- Queries: `fixtures/real-app/snippets/` holds one Drizzle snippet per read query of the app, the same builder chain on the app's own schema module, each citing its source function. Writes are left out: `investigate` measures reads.

## What runs

`pnpm eval:real` (`bench/real-app-run.ts`), all from the app directory, so code locations come out relative to it:

| Run | Command |
| --- | --- |
| `audit` | `khazad audit --repo <app> --schema lib/db/schema.ts` |
| `security` | `khazad security --repo <app> --tenant-column team_id --migrations lib/db/migrations --url ...`: code, footguns, migration and catalog rules (teams are the app's tenants; no `--app-role`, so the role rules are listed as not checked) |
| `migrations` | `khazad migrations lint lib/db/migrations` |
| one per snippet | `khazad investigate --drizzle <snippet> --repo <app> --schema lib/db/schema.ts` |

Every finding becomes `run: rule on object` (the plan node, the constraint, or `file:line` for code), noisy timing rules left out as in the bench, duplicates across the custom and generic plan counted once.

## The labeled set and its method

`bench/real-app-labels.ts` holds the labels. Method:

1. Read the app's schema, migration and every read query, then write down each defect with the reason, before looking at any khazad output. A read query has a defect when, at the seeded scale, it reads a whole table to return at most a few rows (no index on the filtered or joined column); a foreign key has one when its column has no index.
2. Each defect names the run that must show it, the rules that count as detecting it (for a whole-table read: `seq_scan_selective_filter`, `join_filter_removes_most_rows`, `nested_loop_many_inner_loops`) and the object they must name.
3. Run khazad, then classify every finding no defect explains by reading the code it points at: a real problem missed in step 1 becomes a defect, a wrong one a known false alarm with its reason. A defect khazad does not detect stays, marked `knownMiss` with the reason. Labels are never edited to make a run pass.

Scoring (`bench/real-app-score.ts`): a defect is detected when its run reports one of its rules on its object. The run fails (exit 1) on a finding no label explains (`NEW`) or a defect no longer detected that is not a known miss (`REGRESSION`). Known false alarms and known misses are printed and counted, never hidden; a label the run contradicts is printed `STALE`.

## Results

`pnpm eval:real` on the pinned commit:

```text
MISS sign-in:Seq Scan on team_members (known: the Limit stops the scan after the user's row (4,242 rows, 33 pages): under SEQ_SCAN_MIN_PAGES, and the cut scan is no misestimate)
MISS invite-existing-invitation:Seq Scan on invitations (known: 582 pages, under SEQ_SCAN_MIN_PAGES (1,000): the threshold keeps small scans quiet)
score: detected 16/18, falseAlarms 1 (known 1, new 0), precision 0.94
```

- Detected: the 6 foreign keys without an index (`fk_without_index`, each with its Drizzle `index()` line), 6 of the 8 whole-table reads (`getActivityLogs`, `getUserWithTeam`, both scans of the `getTeamForUser` relational query, the checkout and invite membership lookups), drizzle-orm 0.43.1 inside CVE-2026-39356 at `package.json:24`, and the 3 tables carrying `team_id` with row level security off (`tenant_table_without_rls`: isolation rests on every query of the app code). Those 3 were not in the first reading: the catalog pass of `khazad security` reported them, reading the schema confirmed them (step 3), so they are labeled defects.
- Missed (2): `signIn` joins `team_members` without an index, but the `LIMIT 1` stops the scan early for the seeded user (33 pages, under the threshold); the invitation lookup scans 582 pages, under the 1,000 page threshold.
- False alarms (1): `tenant_predicate_missing` on the sign up invitation read by id and email, both from the form. Kept on purpose: by shape it is a read by email that leaks across tenants, only the intent tells them apart.
- Fixed by KZD-35 (the first run had 6): the membership lookups and the user's own activity filter on the table's `user_id` column (the signed-in user's rows), the invitation update takes its id from the row just read, and `estimate_off` no longer fires on the `signIn` scan the Limit cut.
- Migration lint: no finding, right (tables created in the same file are empty).

Precision is 16 true findings out of 17. The footgun rules (`where_may_be_undefined`, `write_without_where`, `mass_assignment`, `like_unescaped_input`, `limit_from_input`) and the migration security rules report nothing on this app, which reading its code confirms (no optional filter in `and()`, every write has a where, `set()` takes named fields or a typed webhook object). The CI job `.github/workflows/eval-real.yml` runs it on every push to `main` and nightly, with no secret.

## Agent eval

`pnpm eval:agent [--model claude-sonnet-5-5] [--top 5]` (`bench/agent-eval.ts`), on demand, never a PR gate (`.github/workflows/eval-agent.yml`, `workflow_dispatch`, needs `ANTHROPIC_API_KEY`):

1. Same app and database, then each snippet's SQL replayed 20 times so `pg_stat_statements` holds the app's queries.
2. `khazad install --harness claude` into the app, then `claude -p "/khazad-autopilot 5"` there with the pinned model, project settings only, no MCP server, tools limited to `khazad`, read, write and sub agents.
3. From the autopilot run: per query the agent's decision and indexes, the `verify` verdict, the `sql-verifier` verdict; tokens and cost from the harness JSON (sub agents included).
4. Judged against `AGENT_ACCEPTED_FIXES` (same reading of the code: the table and leading column of the index that fixes each whole-table read; a query absent there needs no fix). Only a proposal the verifier confirmed is judged; precision is right over kept.

Last run (Claude Code 2.1, `claude-sonnet-5-5`, top 5): the 5 costliest statements are `getTeamForUser`, `getActivityLogs`, the checkout and invite membership lookups and `getUserWithTeam`, all labeled as needing a fix, and all 5 failed at the investigate stage, before any agent hook: Drizzle sends `LIMIT $n` as a parameter and `pg_stat_statements` turns the literals of the relational query (`'[]'::json`, `on true`) into `$n`, and `investigate` derives a value only for a `$n` compared with a column ([known limitations](../known-limitations.md)). So 0 proposals, precision not measurable, 5 labeled fixes missed, 14,703 tokens and $0.01 per query (the session reading the failures, no sub agent started). KZD-34 closed that gap: `investigate` now gives a `LIMIT $n` 10 rows, an `OFFSET $n` 0 and the hidden boolean and json literals their Drizzle value, typed by the server. Replayed without the agent (same seed, same 20 calls per snippet, `khazad autopilot --top 5`), the same 5 statements pass investigate and advise-index and wait for the agent's `analysis.json`; 4 of the 5 advise-index winners match the labels (`team_members (user_id)` twice, `team_members (team_id, user_id)`, `activity_logs (user_id, timestamp DESC)`); for `invite-existing-member` it is `team_members (team_id)` where the label wants `user_id` first, a choice the agent and the verifier are there to challenge. The agent run is to redo with `ANTHROPIC_API_KEY` to measure its precision.

The results file is validated by `parseAgentEvalResult` (`bench/agent-results.ts`, version 1) before it is written, with its markdown table next to it. The last run is [agent-eval.md](agent-eval.md) ([JSON](agent-eval.json)).

Agent results are a trend: the model and the agent are not deterministic, compare runs, never gate on one.
