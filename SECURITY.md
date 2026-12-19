# Security Policy

## Reporting a vulnerability

Use GitHub Private Vulnerability Reporting on this repository (Security tab, "Report a vulnerability"). Do not open a public issue.

Response within one week (best effort, solo maintainer); confirmed issues are fixed first.

## Threat model

khazad guards against accidents: SQL written in good faith, and the side effects of ORM code, run on a developer's own local database. It does not defend against adversarial input. A `--setup` file, a query or a Drizzle or Prisma `--run` snippet is code you chose to run with your own credentials, and a `--run` snippet is arbitrary TypeScript.

### Guaranteed

- Local only, no override: the URL guard accepts localhost, dotted-decimal 127.0.0.0/8, `[::1]`, a unix socket and compose service names. It refuses prod, staging and cloud names, URL parameters that redirect the host, and every URL parameter that is not a connection setting (`client_encoding`, `options`), all before connecting.
- No live or managed server, no override: a local URL can hide an SSH tunnel or a cloud proxy, so the server is checked too. Right after connecting, before any setup, `ANALYZE`, query or `--run` snippet, khazad refuses (exit 3) a server in recovery, a server with a physical replica attached, and one carrying the marker of Amazon RDS or Aurora (role and database `rdsadmin`), Google Cloud SQL (superuser `cloudsqladmin`), Azure (role `azure_pg_admin` with its databases) or Neon (`neon.*` settings). What it cannot recognize is under [Not guaranteed](#not-guaranteed).
- Every unit of work khazad runs is `BEGIN [READ ONLY] ... ROLLBACK` on one reserved connection, with `standard_conforming_strings` on and `client_encoding` UTF8 forced. khazad has no code path that commits.
- Without `--write`, the measured query and its candidate run in a read only transaction, whatever came before: when setups, `ANALYZE` or a candidate index needed write mode, khazad turns the transaction read only once they are done, and PostgreSQL does not let a query turn it back. A function that writes is refused there (exit 4), even when khazad read the statement as a read.
- Transaction control written by accident (`COMMIT`, `ROLLBACK`, `SAVEPOINT`, `PREPARE TRANSACTION`), and statements that cannot run in a transaction or change how the server reads SQL, are refused (exit 2). This covers setups, `--index` and the measured query. The tokenizer lexes like PostgreSQL: comments, literals, dollar quotes, identifiers and blanks. It splits scripts like psql, with parentheses and `BEGIN ATOMIC` bodies kept whole.
- One statement per extended-protocol query: setups, `--index` DDL, the measured query's `PREPARE` and Drizzle `--run` setups are sent statement by statement. The server refuses a text that carries two commands, so a cut the tokenizer gets wrong cannot commit either. Before and after each script, khazad checks the transaction is still open. If it is not, the run fails (exit 4).

### Drizzle `--run` snippets, exactly

- Every statement a snippet sends through `db` is checked by the same guard, in the Drizzle logger, before the driver sends it. Accidental transaction control is refused there (exit 2).
- With the `bun-sql` driver (the default), khazad hands Drizzle a Bun.SQL connection whose parameterless `unsafe` (a `db.execute` without parameters) goes as one extended-protocol query, like the statements with parameters. The server therefore refuses a text with two commands even when the guard misread it.
- With `node-postgres` or `postgres-js`, khazad does not wrap the driver client. A text the guard misreads goes in the driver's own protocol, and a commit it hides is only detected: the check after the snippet fails the run (exit 4) once the transaction has ended. What ran before it may be committed.
- Code that bypasses `db` (`db.$client`, a connection of its own, `psql`) is not checked. Only a commit on khazad's connection is detected afterwards (exit 4).

### Prisma `--run` snippets, exactly

- khazad opens one `pg` connection with the repo's `pg`, starts its transaction on it, and hands the repo's own `@prisma/adapter-pg` a pool that can only reach that connection (asking it for another one fails the run). Without that adapter in the repo, or with a client that refuses a driver adapter (Prisma before 6.16), `--run` is refused (exit 2) before connecting.
- Every statement the client sends goes through khazad's adapter, checked by the same guard before it leaves. `$transaction` becomes a savepoint (the client is told the transaction is phantom, so it sends no `BEGIN` or `COMMIT`), and accidental transaction control is refused (exit 2).
- The `pg` client is not wrapped: a parameterless statement the guard misreads goes in the simple protocol, and a commit it hides is only detected: the check after the snippet fails the run (exit 4). What ran before it may be committed.
- A `PrismaClient` the snippet builds itself (a repo module that creates its own client) has its own connection and is not checked. Hand the injected `prisma` to the repo code instead.

### Project config

- `khazad.config.ts` is TypeScript that khazad imports and runs with your credentials, like a `--run` snippet: only run khazad in a repository whose config you trust. It is validated by a strict schema (unknown keys refused).
- The config cannot relax the guard: a literal `database.url` is checked at load (not local: exit 2), and the resolved URL, whatever its source (flag, config, variable, `.env`), goes through the same guard when the session opens (exit 3).
- Files: `--record` and `khazad baseline` write only inside the state directory (`.khazad/`, or `state.dir` / `--state-dir`), fingerprints and rule ids only, never a query, a parameter or a result; `baseline.json` goes through a temp file and a rename. They never touch the database.

### MCP server

- `khazad mcp` exposes the measuring and review commands as tools over stdio ([the list](docs/mcp.md#tools)), each by running the khazad CLI as a child process: the same guard, the same `BEGIN READ ONLY ... ROLLBACK`, the same exit codes, with no second implementation to drift.
- Assume the MCP client can be prompt injected: its tool arguments are untrusted text. No tool input names a database URL, a file, a setup, `--write`, `--analyze`, an `--out` path or an ORM snippet, and an unknown input is refused. The database is the one the CLI resolves (the server's `--url`, config, `DATABASE_URL`, `.env`) and it goes through the URL guard and the server check.
- A directory given to a tool must be inside the project of the server (its git root, links resolved): `khazad security` runs the TypeScript installed there, so a client must not choose another tree.
- A statement that writes is refused before it runs. Only the person who starts the server can allow it, with `--allow-writes`; it then runs in the same rolled back transaction, and the tools that take it are marked destructive. If the check misreads a write as a read (a function that writes), the read only transaction refuses it, in `compare`, `verify` and `advise-index` too, once their index is built.
- SQL goes to the CLI on stdin or in files only your user can read, deleted after the run, never on a command line other users could list.
- What stays unguaranteed is the same as for the CLI: effects outside the transaction that explicit SQL can still cause (`dblink_exec`, `pg_terminate_backend`, `pg_stat_reset`, see below), and what an index a client proposes calls while it is built. A client can send such a query: run the server only against a database where that does not matter, and only for clients you trust with the credentials of the resolved URL.
- No HTTP transport: the server is a local process of the client.

### Autopilot and the agent CLI it spawns

- At a hook with no agent file, `khazad autopilot` spawns `claude` or `opencode` headless with the installed `sql-optimizer` or `sql-verifier`. The agent's only shell command is `khazad`, it has no tool that writes or edits a file, no web tool and no MCP server. Claude Code loads no settings file (your allow rules would widen its shell): the agents come inline from your installed files. OpenCode runs `--standalone` with everything denied but `khazad`, `read`, `glob` and `grep`, passed in `OPENCODE_CONFIG_CONTENT` at the global level and for the agent, so neither your own config nor the project's widens it. OpenCode lets a redirection through (`khazad ... > file` matches the rule), so its commands run in a `bash --restricted`, which refuses every one.
- khazad holds the agent too, whatever its CLI lets through. Inside such a session it runs `probe`, `stats`, `rules`, `explain`, `investigate`, `advise-index`, `compare` and `verify` only, with the options the loop needs: no option that writes a file, names a setup, a config, an ORM snippet or a database, nothing recorded, and `--write` only when the statement the agent was given writes. Anything else is refused (exit 2), a command added to khazad later included.
- One database: the one the autopilot resolved, whatever set it (`--url`, config, `DATABASE_URL`, `.env`). It reaches khazad in the agent's environment, wins over every other source, and a run without it is refused.
- The agent writes nothing: khazad validates its JSON answer against the schema and writes `analysis.json` or `verdict.json` itself, in the run directory. Its `khazad` is a shim in `<state dir>/agent/`, first on its PATH, that runs this khazad, so every measure it takes goes through the same guard and rollback. The stored verdict is still the verifier's, and `verify` still measures every proposal.
- Not guaranteed: the agent reads files in the working directory and the state directory, where a search can show a line of a `.env`, and it runs with your agent CLI's credentials. An agent given a statement that writes may measure any write on that database, always rolled back. An agent CLI that ignores its own permission flags is outside khazad's control, and so is a plugin of yours that OpenCode loads. Codex is not driven: its sandbox refuses the database socket, and `codex exec` cannot select an installed agent.

### Statistics snapshots and seeds

- `khazad stats --snapshot` reads `pg_class` and `pg_stats` only: numbers (row estimate, null fraction, n_distinct, correlation, frequencies) and foreign keys, never a table row. The most common values are row content and may be personal data, so they are left out unless you pass `--with-mcv`; the file then says `withMcv: true`. Review a snapshot before you commit or share it.
- `khazad seed` only prints or writes SQL and commits nothing: apply it with `--setup` (rolled back) or a SQL client of your own. Its output is numbers and, from a `--with-mcv` snapshot, those values as literals.

### What `khazad security` checks in your project

This is about your code and database, not about khazad itself. `khazad security` runs every security rule in one report, read only, each finding with a CWE and a `security-severity` (SARIF), `--fail-on critical|high|medium|low` gating on that band:

- Code, read with the repo's own TypeScript: `sql.raw` or `sql.identifier` of a non constant, `db.execute` of a built string, SQL built by concatenation, a where that can vanish, a write with no where, a request body written as is, unescaped `LIKE` input, an uncapped limit, a query on a tenant table without its tenant column (`--tenant-column`), and the installed drizzle-orm against a committed CVE table.
- Migrations, the drizzle-kit folder: RLS disabled or no longer forced, a policy dropped and not created again, grants to `PUBLIC`, `SECURITY DEFINER` without `search_path`, an extension that reaches outside, a role given `SUPERUSER` or `BYPASSRLS`.
- Catalog of the local database, in a read only transaction (`--offline` skips it): the app role's attributes and table ownership, `PUBLIC` grants and default privileges, `SECURITY DEFINER` functions, functions in a schema the app can write, extensions that reach outside, secrets stored as plain text, and with `--tenant-column` its tables without RLS and policies that read no tenant column.

Not checked: dependencies other than drizzle-orm, code that builds SQL outside Drizzle calls, and the prod server itself (an environment finding is a fact of the local server, to check on prod by hand). A rule that cannot run (no TypeScript, no migrations folder, `--offline`, no app role) is listed under Not checked, never passed silently.

### Not guaranteed

- A server the guard cannot recognize. A tunnel to a self-hosted server with no replica attached looks exactly like a local one, and so do AlloyDB and hosted Supabase (no marker proven: a local Supabase stack carries the same roles). Never give khazad a forwarded port to a server you care about.
- What a measured write leaves behind. `--write`, the autopilot (writes are in its top unless `--reads-only`) and `--run` execute the statement for real, several times, then roll it back. No row change stays, but these do: sequence and identity values it consumed, dead tuples and WAL (bloat until the next vacuum, WAL sent to an archive), and whatever a trigger did outside the transaction (an HTTP call, `dblink`, a file). While it is measured, its row locks make other sessions wait, and the comparison of a rewritten write blocks other writes on the tables it changes. Measure writes on a disposable copy when one of these matters.
- What building an index runs. `CREATE INDEX` and `ANALYZE` call the functions of an expression index or a predicate in a transaction that still writes. PostgreSQL accepts only functions declared `IMMUTABLE` there, but one declared so wrongly can write: its rows are rolled back, a sequence or an outside effect is not. `verify` also samples the write cost of an index with real writes of its own, rolled back, with the triggers of the table off; a role that is not a superuser still fires the triggers of the tables a `CASCADE` reaches.
- Effects outside the transaction, which no rollback undoes. Explicit SQL can still cause them: `dblink_exec`, `COPY ... TO PROGRAM` or `COPY ... TO '<file>'`, replication slots (`pg_create_*_replication_slot`), `pg_terminate_backend` and `pg_cancel_backend`, `setval` and `nextval` (refused without `--write`), `pg_stat_reset*`, `lo_export`, `pg_reload_conf`. The same goes for planner counters refreshed by `ANALYZE` and `CREATE INDEX`.
- Adversarial SQL or snippets built to slip past the guard. A Drizzle or Prisma `--run` snippet is arbitrary TypeScript run with your credentials: see the sections above for what is checked on those paths.

### In scope

A way for SQL or ORM code written in good faith to commit, or to reach a non-local database, is in scope and high priority, as is the guard refusing such code by mistake.

khazad has no runtime dependency besides Bun, apart from Zod, and the MCP SDK in the MCP server, both bundled in the published files with their licences; reports on dev dependencies are welcome at lower priority.
