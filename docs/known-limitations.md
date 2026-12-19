# Known limitations

Gaps khazad knows about and does not close today, each with the reason. A fix that closes one removes its entry.

## Thresholds have no CLI control

The rule thresholds (`deep_offset` reads at least 1000 rows it skips, `stale_stats` shares, the audit ratios) are constants listed in `--help`. No flag and no config key overrides them, on purpose: a threshold that moves between machines would make a baseline unreproducible ([thresholds](thresholds.md)).

## Verdict

- A sort or a hash keeps one `work_mem` per process. An index that turns a parallel scan into a serial one can make the same sort spill, or spill more, with far fewer buffers: it is rejected, with the temp blocks in the reason. Measure it again with `--after-setup` raising `work_mem`.
- Time decides only with 4 warm runs a side and 1 ms of gap: a candidate slower by less, or measured with `--runs` under 5, is reported and not rejected.
- The first run is not a cold read: khazad drops no cache, neither PostgreSQL's nor the system's. The JSON field stays named `cold`.
- Values of one real row are taken per table (per alias when a table appears twice). Values of two joined tables are picked apart, so a combination across a join can match no row.
- The order of a rewritten read is proved on the rows measured: each group of rows tied for the baseline's `ORDER BY` must sit at the same place, and ties may swap. Only the outermost `ORDER BY` counts, since PostgreSQL promises no order for one inside a subquery or a CTE. An order khazad cannot read (`USING`, a query wholly in parentheses, an expression over a `UNION`), one that changes from run to run and ties cut by a `LIMIT` are `inconclusive`, never a keep. `compare` checks the rows and their order only with `--check-results`; without it, only a missing `ORDER BY` is refused.
- The choice of the generic plan is tested on 5 executions with the same values. A mix never costs more on average than its dearest value, so "never picked" holds for any mix of the measured values, not for a value no scenario holds.

## Server guard

- The check after connecting recognizes a standby, a server with a physical replica attached, Amazon RDS and Aurora, Google Cloud SQL, Azure and Neon. It cannot recognize a tunnel to a self-hosted server without replica: nothing that server says differs from a local one. AlloyDB and hosted Supabase have no marker khazad could prove absent from a local stack or a restored dump, so they pass too. The Neon marker was read in its source code, not confirmed on a live compute.

## Writes

- The proof that a rewritten write has the same effect (`same_rows`) holds for the parameters measured and the local data. No tool found proves two PostgreSQL writes equivalent in general.
- The proof is a comparison of changed rows, in every table a cascade or a trigger reaches. Effects outside the tables (sequences consumed, `NOTIFY`, a trigger calling another server) are not compared.
- A column that varies on every run of both sides (`gen_random_uuid()`, `clock_timestamp()`, a serial) is left out and named in `excluded`. `now()` is constant in a transaction, so it never varies: two sides that both write it are equal.
- `inconclusive`, so never a keep: a foreign table (no trigger can capture it), an inheritance child, triggers turned off (`session_replication_role`), a role that cannot create a trigger on the table, rows picked at random, a write that changes no row on any scenario, a `TRUNCATE`, a DDL or a foreign table reached by a function, and more than 100,000 rows changed or returned (the comparison reads them all, twice a side).
- A write of many rows leaves dead rows after each rolled-back run, and the next run reads them: the second run of the same write of a whole table cost up to 39 % more blocks in our measures. khazad then measures two rounds, and answers "not conclusive" (`inconclusive` in `verify`) when they disagree or when PostgreSQL changes its plan on the bigger table. A gain of 10 to 20 % on such a write is often left undecided. A second khazad command starts on the dead rows of the first: `VACUUM` the table in between.
- Comparing the rows a rewrite changes creates triggers on every table it reaches, rolled back with the rest. They take a `SHARE ROW EXCLUSIVE` lock: other sessions can read those tables, not write them, until the comparison ends.
- WAL, full page images and the share of HOT updates are numbers without a verdict: no threshold was found that separates a good write from a bad one.
- One session, one transaction: lock waits, `SKIP LOCKED` under concurrency and the size of a batch committed apart are not measured.
- Deferred constraints are checked at the end of the statement (`SET CONSTRAINTS ALL IMMEDIATE`), unless a setup sets them: a write that is only valid at commit, across several statements, is refused by the server.
- Values picked by khazad that the server refuses (a duplicate key, a check) leave that scenario out, named; when every one is refused, pass `--params`.

## Index advisor

- Candidates pair every two columns a plan uses on a table, so their count grows with the square of those columns. A single plan touches few columns per table, and with HypoPG each pair costs one plain EXPLAIN, never an execution; only `--top` candidates are built for real.
- Candidate names join the table and its columns with `_` (`khazad_adv_orders_user_id`), so columns `a_b` and `a`, `b` give the same name. Each candidate is built alone in its own rolled-back transaction and the DDL lists its columns quoted, so no measurement ever mixes them; rename the winner if your schema has such columns.
- A table is carried as `schema.table` text, the format of a VERBOSE plan, so a schema whose name holds a dot is split at the wrong place and its candidates fail to build.
- A column whose type has no btree operator class (`json`, `point`, `xml`) used by `=` yields a btree candidate that PostgreSQL refuses: `advise-index` fails with the server error (exit 4). Rare in filters; leave that query out or index an expression of a supported type.
- Sort columns come from the `Sort Key` of the plan. When an existing index already serves the `ORDER BY`, the plan has no sort, so `(tenant_id, created_at DESC, amount)` is not tried on top of an existing `(tenant_id, created_at DESC)`: measure it with `compare --index`.
- Candidates use the default null order of each direction. `ORDER BY x DESC NULLS LAST` is not served by an index on `x DESC`, so its sort first candidate still sorts; add `NULLS LAST` to the key by hand and measure it with `compare --index`.
- Without HypoPG nothing ranks the candidates: the first `--top` in generated order are measured, so a better one further down is missed; raise `--top` or install HypoPG. With an equality, a range and an `ORDER BY ... LIMIT` on one table, range first and sort first lead that order, so the default `--top 3` measures both. The equality column alone is then left out: it leads the three measured candidates, which read no more rows, so it only wins on a tenant of a few rows, by a page (3 buffers against 4 on 8 rows); the winner is then a column or two wider than needed.
- khazad never runs VACUUM (it cannot in a transaction), so a covering index on a table whose visibility map is not set gets the `vacuumFirst` verdict instead of its index only scan gain. A table filled by `--setup` is never vacuumed: commit the seed, `VACUUM (ANALYZE)` it, then measure.

## Migration lint

- Statements are read with the kit tokenizer, not a PostgreSQL parser: `CREATE TABLE`, `CREATE INDEX` and the `ALTER TABLE` actions drizzle-kit emits are classified, anything else (`CREATE TYPE`, `DO` blocks, `DROP`) is listed with no lock and never flagged.
- The old type of a column comes from the earlier migrations of the folder only: a column created outside them counts as rewritten on any type change. `timestamp` to `timestamptz` is flagged though it skips the rewrite when the session TimeZone is UTC.
- A default calling a function the lint does not list as stable or immutable counts as volatile: a user function marked `IMMUTABLE` is flagged as a rewrite.

## Drizzle call sites

- The call site is the line where the `db` chain starts (`db.select()`, `db.query.x.findMany()`), not the line of the `await`: a builder made in a helper and awaited elsewhere points at the helper. Bun's stack inside the Drizzle logger stops at `QueryPromise.then`, so the start of the chain is the last line khazad can read.
- A statement sent through `db.$client`, or built by a `db` the snippet makes itself, has no call site (no `location`, left out of `--sarif`). Build mode never has one: nothing runs.

## Security code rules

- The code rules parse with the repo's own `typescript` (khazad ships no parser: no runtime dependency): a repo that does not resolve one gets them under Not checked. TypeScript 7 ships no parser API khazad can use: install `@typescript/typescript6` next to it, khazad picks it up.
- Syntax only, no types and no data flow: a value is static when the same file fixes it (literal, `const`, ternary of literals, lookup in a `const` table). A constant imported from another file, or a lookup keyed by a typed union, still fires; a variable that only ever holds a constant at run time cannot be told apart.
- `sql` is followed through a named import from `drizzle-orm` (aliases included), not through `import * as orm` or a re-export from a local module. `execute` and string concatenation are read on any client.
- The footgun rules stay inside one file and follow names only through `const`, `let` initializers and destructuring in scope: a filter or a request body passed through a helper in another file, or reassigned, is not seen. A request is recognized by its shape (`req`/`request` with `.body`, `.query`, `.params`, `c.req.json()`, `request.json()`, `searchParams.get`), so a body renamed into a function parameter is not one; a guard on a lost filter counts only as an `if` that throws or returns before the query in the same or an enclosing block.
- The CVE table is committed and updated by hand from the advisory: a CVE published after the last update is not reported.
- `tenant_predicate_missing` knows tenant tables only from `pgTable` and `pgSchema(...).table` calls of `--repo` (`pgTableCreator`, a table built by a helper or defined in another package is missed) and table references by name: an `alias()` of a tenant table, raw `sql` statements and `db.$count` are not read.
- Precision first: a query whose condition it cannot read (a variable, a spread, a helper call), a `$dynamic()` or stored then extended query, and a subquery are skipped, never reported. A tenant condition ANDed at the top of the `where` or of an inner join counts on any table of the query (a joined parent), whatever its value; only `user_id` is tied to the table read.

## Health commands

- `audit --security` findings name catalog objects, not source lines: `--sarif` lists the security rules with their `security-severity` and CWE tag but no result for them (a result needs a file and a line); `--json` and `--fail-on` carry them. `khazad migrations lint` and `khazad security` give the file and line of the ones a migration plants.
- `audit --security` checks only the database it connects to and its local roles: the prod roles and settings (`environment` findings) are checked by hand, and column-level grants to `PUBLIC` are not read.
- `rls_policy_tenant_drift` reads the columns a policy depends on (`pg_depend`): a policy that reaches the tenant only through a function (`USING (my_tenant_check(id))`) is reported; a tenant column of another table counts once the policy also reads a column of its own (correlation is not proved), and the roles a policy applies to are not read, so a `USING (true)` meant for an admin role is reported.
- `probe` and `audit` read catalogs under `--lock-timeout` (2 s by default). Concurrent DDL holding a lock on a table they read makes them fail with SQLSTATE 55P03 (exit 4) instead of waiting; rerun once the DDL ends.
- `audit` findings (`unused_index`, `duplicate_index`, `redundant_index`, `invalid_index`, `fk_without_index`, `bloat`) name no file: they reach `--json` and `--fail-on`, not `--sarif`. An index to drop gets a removal instruction, not the line number of its `index()` call. An index name is matched without its schema, so two schemas with the same index name share a finding text. A foreign key column name holding a comma and a space is split wrongly in its Drizzle line.

## Statistics freshness

- `stale_stats` reads `n_mod_since_analyze`, page growth, live rows and VACUUM since the last ANALYZE. Updates that stay inside existing pages (HOT updates with free space, `fillfactor` below 100) without growth are not seen. The planner's row counts are not skewed there; the value distribution can be. A check that does not depend on these counters (sampling against `pg_stats`) is not built.

## Verify write cost

- `write_cost` deletes and reinserts the first 100 rows of the table in physical order, then updates their first key column to another value of the table, all rolled back. The triggers of the table are off during the sample, so nothing they do outside the transaction happens and their cost is not counted. With a role that is not a superuser, foreign keys still work: a RESTRICT one pointing at the table makes the sample fail (the check is `inconclusive`, as with a generated column), and a CASCADE one reaches rows of other tables, whose own triggers then run.
- An index whose first key is an expression, a column holding a single value, or a key the table refuses to change (unique, foreign key, check) gets no update sample.
- WAL bytes include full page images when a checkpoint falls between runs: the warm median of 3 runs after a first one damps it, the numbers inform and never decide.
- On a partitioned parent, `ctid` repeats across partitions, so the sample moves up to 100 rows per partition.
- `n_plus_one_scaling` counts calls per scale, not time: Drizzle's logger fires before the send, so a statement has no duration. It also needs a snippet that sizes its loop from the data; one that loops over a constant list gives the same count at every scale and is read as bounded.

## Autopilot

- khazad spawns `claude` or `opencode` itself when an `analysis.json` or a `verdict.json` is missing. With `--agent none`, no agent CLI on `PATH`, or inside a harness session, it stops there and `--resume` goes on once the file is written. Codex is never spawned.
- The limits of a spawned agent rest on its CLI applying the permissions khazad passes: khazad checks what reaches its own command (the database, the commands and options allowed), not what the CLI lets out. [SECURITY.md](../SECURITY.md#autopilot-and-the-agent-cli-it-spawns) says what each one holds.
- The spawned agent gets no ORM snippet, setup or `--analyze`: a fix that needs one to be measured (extended statistics, a Drizzle rewrite at the call site) stays a lead in its answer, to measure by hand.
- A verdict rewritten after it was stored is not read again: the stored one (`verified-run.json`) stays until that file is removed.

## Tenant predicate on lookups by a user supplied key

`tenant_predicate_missing` accepts a read scoped to the signed-in user (`eq` on the table's `user_id` column) and a write on the row a query of the same table just read, but not other ways an app finds its tenant: a read by a key the user supplies (on the real app eval, the sign up invitation read by id and email from the form) has the shape of a read by email that leaks across tenants, so it stays reported. Mark such a lookup with `// khazad-ignore tenant_predicate_missing`. The rule reads predicates, never where a value comes from: `eq(T.userId, input.userId)` passes as `eq(T.tenantId, input.tenantId)` does. Owner columns are `user_id` only; a relational `where` callback (`(t, { eq }) => eq(t.userId, id)`) is not read as owner scoped.

## Prisma schema

- A model with no `@@schema` is placed in the `?schema=` of the datasource `url` of the schema files, a literal or `env("NAME")` read from the process environment (a `.env` file is not read). Prisma 7 keeps the url in `prisma.config.ts`, which khazad does not evaluate: with it, or with an unset variable, models default to `public`; use `@@schema` or export the variable.
