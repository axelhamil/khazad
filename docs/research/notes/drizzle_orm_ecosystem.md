# Drizzle ORM ecosystem and comparable ORM tooling for query performance analysis (as of 2026-12-04)

Method: GitHub metadata pulled with `gh api` on 2026-12-04 (stars, license SPDX, `pushed_at`), npm metadata via `npm view`, tarballs of `drizzle-kit@0.31.11` and `drizzle-kit@rc` (1.0.0-rc.6) inspected locally for `.d.ts` exports. "pushed" = last push date, not last release.

## Drizzle-specific: official packages (eslint plugin, kit API, seed, studio, logging/OTel, MCP)

### Takeaway
Drizzle ships almost no performance tooling itself: the ESLint plugin has only 2 rules (delete/update without where), there is no official OTel instrumentation and no N+1 detector. Useful building blocks are `drizzle-kit` programmatic API (reshaped in 1.0 rc), `.comment()` (sqlcommenter tags, new in v1), and `drizzle-seed` (seeded PRNG, weighted distributions but no stats-driven profiling).

### Cited Findings
- drizzle-orm repo: TypeScript, Apache-2.0, 36,566 stars, pushed 2026-12-04, not archived — [GitHub](https://github.com/drizzle-team/drizzle-orm)
- npm dist-tags: `latest` = drizzle-orm 0.45.4 / drizzle-kit 0.31.11; `rc` = 1.0.0-rc.6; `beta` = 1.0.0-beta.22. rc releases: rc.1 2026-04-30, rc.2 2026-05-05, rc.3 2026-05-18, rc.4 2026-06-27, rc.5 2026-10-21, rc.6 2026-11-20 — [npm drizzle-orm](https://www.npmjs.com/package/drizzle-orm), [GitHub releases](https://github.com/drizzle-team/drizzle-orm/releases)
- eslint-plugin-drizzle 0.2.3 (Apache-2.0, last npm modification 2026-10-21; that date is the shared monorepo republish of dist-tags, not necessarily a code change). Source lives in the drizzle-orm monorepo under `eslint-plugin-drizzle/`; rules directory contains only `enforce-delete-with-where.ts` and `enforce-update-with-where.ts`; the `all` and `recommended` configs are equivalent — [npm](https://www.npmjs.com/package/eslint-plugin-drizzle), [docs](https://orm.drizzle.team/docs/eslint-plugin), [GitHub tree](https://github.com/drizzle-team/drizzle-orm/tree/main/eslint-plugin-drizzle/src/rules)
- The old standalone `drizzle-team/eslint-plugin-drizzle` repo returns 404 on 2026-12-04 (merged into the monorepo) — gh api check
- drizzle-kit 0.31.11 (MIT) `api` module exports for Postgres: `generateDrizzleJson(imports, prevId?, schemaFilters?, casing?) => PgSchema`, `generateMigration(prev, cur) => Promise<string[]>`, `pushSchema(imports, drizzleInstance, schemaFilters?, tablesFilter?, extensionsFilters?) => Promise<{hasDataLoss, warnings, statementsToExecute, apply}>`, `startStudioPostgresServer`; parallel SQLite/MySQL/SingleStore variants — local inspection of [drizzle-kit@0.31.11 tarball](https://www.npmjs.com/package/drizzle-kit/v/0.31.11) `api.d.ts`
- drizzle-kit 1.0.0-rc.6 replaced the single `api` entry with per-dialect entries: `exports` map has `.`, `./cli`, `./api-*`, `./payload/*`. `api-postgres` exports `generateDrizzleJson`, `generateMigration`, `pushSchema`, `reconstruct`, `up`, `startStudioServer`, plus types `Hint`, `MissingHint`, `MissingHintsError`. Package also ships a `skills/` directory — local inspection of [drizzle-kit@rc tarball](https://www.npmjs.com/package/drizzle-kit/v/rc) `package.json` and `api-postgres.d.ts`. Exact 1.0 signatures of `generateMigration`/`pushSchema` were not extracted (minified chunk), see Gaps.
- Hints/`MissingHintsError` indicates rename-resolution is now explicit in the programmatic API (inferred from type names only, not read from docs) — see Inferences.
- drizzle-kit MCP server: `drizzle-kit mcp` (stdio), tools to generate migrations, check migration history, pull schema; "Generating a migration writes a file but does not apply it". Docs examples use `drizzle-kit@rc` — [docs](https://orm.drizzle.team/docs/drizzle-kit-mcp)
- `.comment()` on select/insert/update/delete appends sqlcommenter-format comments, e.g. `select ... from "users" /*route='%2Fapi%2Fusers',trace='true'*/`; cannot be used after `.prepare()` — [docs](https://orm.drizzle.team/docs/sql-comments)
- JIT mappers (opt-in `jit: true`) and codecs introduced in v1; rc.1 notes claim 25-30 % latency reduction and 14,500 to 15,300 rps in the team's own benchmarks; rc.1 also removed RQB v1 `._query` for postgres and changed the casing API (breaking) — [rc.1 release notes](https://github.com/drizzle-team/drizzle-orm/releases/tag/v1.0.0-rc.1), [JIT docs](https://orm.drizzle.team/docs/jit-mappers)
- Docs have a "Performance > Queries" page which only covers prepared statements and `sql.placeholder` (no analysis tooling) — [docs](https://orm.drizzle.team/docs/perf-queries)
- drizzle-seed 0.3.1 (Apache-2.0): seedable pRNG, `seed(db, schema, {count, seed, version})`, `.refine()` per table/column, `weightedRandom` for column values and for child counts via `with` (e.g. 60 % 1-3 children, 30 % 5-7, 10 % 8-10), `reset()` runs `TRUNCATE ... CASCADE` on Postgres. Default count 10 rows/table — [docs](https://orm.drizzle.team/docs/seed-overview), [npm](https://www.npmjs.com/package/drizzle-seed)
- drizzle-seed determinism is versioned: generator outputs are frozen per `version` (v1 0.1.1, v2 0.2.1, v3 0.4.0, v4 LTS 1.0.0-beta.8), so the same seed number gives the same data only for a pinned version — [docs](https://orm.drizzle.team/docs/seed-versioning)
- drizzle-seed limits: `with` works only parent-to-child (one-to-many), not circular refs; no support for two composite unique constraints sharing a column; unique columns need generators exposing `isUnique` — [docs](https://orm.drizzle.team/docs/seed-overview)
- Drizzle Studio npm package (`drizzle-team/drizzle-studio-npm`): 102 stars, no license in GitHub metadata, pushed 2026-05-24 — gh api. Studio is a closed-source-ish UI; `startStudioServer` is exposed in kit API.
- `drizzle-team/drizzle-kit-mirror` is archived (2024-11-06), docs/issues-only repo — gh api
- Drizzle's own logging: only the generic `logger` hook (not re-verified here); release notes for v0.28.5 state the OpenTelemetry logic inside the ORM is not meant to be used by Drizzle (tracer collects stats but sends nothing) — [v0.28.5 notes](https://orm.drizzle.team/docs/latest-releases/drizzle-orm-v0285) (as summarized by search; page not read in full)

### Inferences
- For khazad, `.comment({route, repo, method})` is the cleanest deterministic way to map `pg_stat_statements` / `pg_stat_activity` entries back to call sites without AST work: sqlcommenter text is part of `query`, but `pg_stat_statements` normalization will keep the comment text, so tags with high-cardinality values would split entries. Tag with static identifiers only (repo.method), not request ids.
- `generateMigration` in 0.31 takes two JSON snapshots and returns `string[]` statements, which is exactly what khazad uses for index DDL. In 1.0 rc it still exists in `api-postgres` but the dialect-specific import path changes (`drizzle-kit/api-postgres` vs `drizzle-kit/api`); khazad should pin the dialect entry and gate on drizzle-kit version.
- `Hint`/`MissingHintsError` types suggest rename prompts are surfaced as thrown errors with hints in 1.0 instead of interactive prompts; khazad would need to pass hints or catch the error when only adding indexes (not verified).
- drizzle-seed gives reproducibility (seed + version) and hand-specified skew (weightedRandom), but nothing infers distributions from an existing DB.

### Gaps
- Exact 1.0 rc signature and behaviour of `generateMigration` and `pushSchema` (compiled chunk not read; docs page for programmatic API not found).
- Whether `pg_stat_statements` keeps sqlcommenter comments verbatim in `query` (Postgres behavior, not sourced here; belongs to the Postgres researcher).
- Drizzle `logger` interface details in 1.0 rc not re-read from docs.

## Drizzle OpenTelemetry, query logging and N+1 detection (community)

### Takeaway
Drizzle has no official OTel instrumentation or N+1 detector. Several small community packages exist (all low maturity); N+1 detection in the JS world is mostly generic driver-level or span-counting tools, and several brand-new repos (2026) target Drizzle but have 0-12 stars.

### Cited Findings
- No official OpenTelemetry instrumentation; community packages: `autotel-drizzle` 1.0.14 (Apache-2.0, npm modified 2026-12-03), `@kubiks/otel-drizzle` 2.1.0 (MIT, last published 2025-10-05, so stale), `@api-blitz/otel-drizzle` 1.1.1 (MIT, 2026-09-25, needs `@opentelemetry/api` peer dep) — [npm autotel-drizzle](https://www.npmjs.com/package/autotel-drizzle), [npm @kubiks/otel-drizzle](https://www.npmjs.com/package/@kubiks/otel-drizzle), [npm @api-blitz/otel-drizzle](https://www.npmjs.com/package/@api-blitz/otel-drizzle), [oneuptime guide](https://oneuptime.com/blog/post/2026-02-06-trace-drizzle-orm-queries-opentelemetry-nodejs/view), [autotel docs](https://jagreehal.github.io/autotel/integrations/drizzle/)
- LogTape adapter `@logtape/drizzle-orm` (2.3.x on JSR) plugs LogTape as Drizzle's logger — [JSR](https://jsr.io/@logtape/drizzle-orm@2.3.3)
- Span-count N+1 approach: count child DB spans per parent span and flag over a threshold — [oneuptime](https://oneuptime.com/blog/post/2026-02-06-debug-n-plus-1-queries-span-counts/view); AppSignal added N+1 detection in its OTel trace timeline (commercial) — [AppSignal blog](https://blog.appsignal.com/2026/04/15/n-1-detection-in-appsignals-opentelemetry-trace-timeline.html)
- New small N+1 detectors found by GitHub search (all young, tiny): `oniani1/queryguard` (MIT, 12 stars, pushed 2026-04-16, "detect N+1 at the driver level, any ORM"), `yeongjunyoo/queryward` (MIT, 0 stars, 2026-06-29, tests), `AnujChhikara/cardinal` (MIT, 0 stars, 2026-07-19, static linter for TS/JS N+1 loops and more), `GapHunterLabs/vscode-n-plus-one-query-companion` (Apache-2.0, 0 stars, 2026-11-23, VS Code, TypeORM/Sequelize/Drizzle), `culpritsql/culprit-devtools` (MIT, 0 stars, 2026-12-01), `rakibulislam8226/nest-debug-panel` (MIT, 6 stars, 2026-11-23) — GitHub search for "drizzle n+1" / "N+1" (repo metadata via gh api; contents not audited)
- Drizzle-specific lint/safety community tools: `TeamWarp/biome-plugin-drizzle` (10 stars, license "other", pushed 2026-04-27; Biome plugin enforcing `.where()` on delete/update), `rodrigobnogueira/drizzle-migration-lint` (MIT, 3 stars, 2026-11-01; flags drizzle-kit migrations that lock/rewrite tables), `cressie176/drizzle-explain` (MIT, 0 stars, 2026-09-02) — gh search
- DEV post: RQB `with` generates correlated/lateral subqueries rather than joins, so indexes on join keys still matter; check with EXPLAIN — [dev.to](https://dev.to/hirodeath/drizzles-with-is-not-a-join-peeking-at-the-sql-it-actually-generates-57el) (secondary source); docs state RQB uses lateral joins and PlanetScale (MySQL) lacked support — [v0.28.0 notes](https://orm.drizzle.team/docs/latest-releases/drizzle-orm-v0280)
- GitHub issue search (drizzle-orm) for "RQB v2 performance", "relational query slow lateral", "N+1" returned no issue specifically about RQB v2 SQL performance; hits were unrelated rc bugs (#6147, #6713, #6728, #6653, #6716) and #6391 (TS cost of `$inferInsert` is quadratic in column count, 0.45.x, open) — `gh search issues` on 2026-12-04

### Inferences
- A deterministic N+1 detector for khazad can be built from the captured SQL stream (what prosopite does) rather than from any Drizzle hook; none of the Drizzle-specific JS tools above is mature enough (stars, age) to depend on, but `queryguard` and `cardinal` are worth a code read for ideas.
- Because RQB v2 emits one query with lateral subqueries, "N+1" in Drizzle mostly comes from user-written loops with `findFirst`/`select` inside `map`, which is exactly the repeated-fingerprint-from-same-call-site pattern.

### Gaps
- No evidence found on RQB v2 SQL performance regressions in issues (search was shallow: 3 queries). Not read: discussion #2316 (RQB v2 design, 29 comments) and PR #4439.
- Maturity of autotel-drizzle (star count, repo URL) not checked.
- Contents/quality of the 2026 N+1 repos not audited.

## Other ORMs and N+1 detection algorithms (inspiration)

### Takeaway
The deterministic approach that works best is prosopite's: subscribe to every SQL query within a scoped scan, group by (call stack, query fingerprint), report groups of at least N (default 2). Bullet instead tracks association loading and has known false positives. Prisma Optimize is closed and has been sunset.

### Cited Findings
- Prosopite (`charkost/prosopite`): Ruby, Apache-2.0, 1,925 stars, pushed 2026-10-26. Algorithm: subscribes to ActiveRecord SQL notifications; within a scan (request/job/test) reports queries that run more than once from the same call stack with the same fingerprint (same query modulo values); different databases never counted together. Optional `pg_query` (libpg_query binding) makes fingerprints more precise. Config: `min_n_queries` (2), `min_duration_ms`, `sample_rate`, `allow_stack_paths`, `ignore_queries`, `ignore_location_paths`, todo-file baseline (`record_todo`), JSON-lines report (`json_report`, "e.g. for coding agents"), GitHub annotations, fix suggestions (`includes(:assoc)`, counter cache for COUNT) — [README](https://github.com/charkost/prosopite), [repo](https://github.com/charkost/prosopite)
- Prosopite vs Bullet: Bullet (`flyerhzm/bullet`, MIT, 7,347 stars, pushed 2026-10-27) tracks association loading and also detects unused eager loading and counter-cache needs, but misses N+1 not run via associations (e.g. `Chair.find(leg.chair_id)`, `first/last/pluck` on collections) and is "known for false positives"; Rails `strict_loading` raises on every lazy load and misses non-association N+1 — [prosopite README comparison](https://github.com/charkost/prosopite), [bullet repo](https://github.com/flyerhzm/bullet)
- `palkan/n_plus_one_control` (Ruby, MIT, 582 stars, pushed 2026-11-25): RSpec/Minitest matchers that assert query count does not grow with data size (run the block with two data scales and compare counts) — [repo](https://github.com/palkan/n_plus_one_control) (technique from my knowledge of the gem, README not re-read here)
- `jmcarp/nplusone` (Python, MIT, 1,070 stars, last push 2022-11-25): abandoned-looking, last activity 4 years ago — gh api
- `taobojlen/django-zeal` (MIT, 209 stars, pushed 2026-10-14): successor to nplusone, detects N+1 from missing prefetches and from `.defer()/.only()/.get()`, reports `N+1 detected on social.User.followers at myapp/views.py:25`, configurable thresholds, allow-list, 3-5 % overhead — [README](https://github.com/taobojlen/django-zeal)
- `jazzband/django-silk` (MIT, 5,004 stars, pushed 2026-11-16): profiling middleware recording requests and SQL queries — gh api (description "Silky smooth profiling for Django")
- `django-query-profiler/django-query-profiler` (BSD-3-Clause, 141 stars, last push 2022-11-25): stale — gh api
- Prisma Optimize: sunset announced 2026-03-23, replaced by Query Insights built into Prisma Postgres (hosted dashboard, no client extension). Reasons given: client extension friction, limited SQL visibility, AI recommendations lacked SQL context, manual profiling — [Prisma blog](https://www.prisma.io/blog/sunsetting-prisma-optimize). `@prisma/extension-optimize` 2.0.1 on npm (last modified 2026-03-24, no license field shown) — npm. The Prisma ORM repo (now `prisma/orm`, Apache-2.0, 47,825 stars) is open source; no evidence the Optimize recommendation engine is — [GitHub](https://github.com/prisma/orm); recommendations catalog is documented at [prisma.io/docs/optimize/recommendations](https://www.prisma.io/docs/optimize/recommendations) (page not read)
- Other ORM repos for reference: Kysely (MIT, 14,396 stars, pushed 2026-12-04), TypeORM (MIT, 36,688), MikroORM (MIT, 9,283), Laravel framework (MIT, 35,391), Hibernate ORM (Apache-2.0, 6,493) — gh api
- Sentry N+1 detection in the trace timeline is a commercial span-based approach — [Sentry docs](https://docs.sentry.io/product/issues/performance-issues/n-one-queries)

### Inferences
- Reusable design from prosopite for khazad: (1) scoped scan around one repository method execution, (2) fingerprint = normalized SQL (libpg_query fingerprint via `libpg-query`/`pg_query` equivalents), (3) call-stack key, (4) threshold N, (5) allowlist + todo baseline file, (6) JSON-lines output for agents. In khazad the "call stack" can be replaced by the repository method id since each method runs in its own rolled-back scope.
- n_plus_one_control's two-scale approach is deterministic and complements fingerprint grouping: run the same repo method with data of size n and 2n, flag if query count scales.
- Laravel `preventLazyLoading` and Hibernate Statistics: not researched; both are runtime counters/guards (strict mode throws on lazy load; Statistics counts queries/entity loads) — unverified from my background knowledge, see Gaps.

### Gaps
- Laravel `Model::preventLazyLoading()` and Hibernate `Statistics`/`hibernate.generate_statistics` not looked up (out of the 15-call budget); no source cited.
- Prisma Query Insights recommendation catalog and Prisma Optimize licensing of `@prisma/extension-optimize` not verified; Kysely plugins, TypeORM/MikroORM tooling for performance not researched.
- n_plus_one_control README not re-read; Bullet internals not read.

## Static analysis of SQL in TypeScript and mapping call sites

### Takeaway
SafeQL (MIT, active) and pgTyped (MIT, active) validate/type raw SQL against a live DB using the Postgres parser; `sqlc-gen-typescript` is stale. None extracts Drizzle builder queries, so mapping `pg_stat_statements` to Drizzle call sites needs either sqlcommenter tags at runtime (`.comment()`) or a custom ts-morph/TypeScript-compiler AST pass.

### Cited Findings
- SafeQL (`ts-safeql/safeql`): TypeScript, MIT, 1,574 stars, pushed 2026-11-23. ESLint plugin (`@ts-safeql/eslint-plugin`, needs `libpg-query`) that infers result types and validates raw SQL in template literals against PostgreSQL; works with pg, Postgres.js, Prisma, Sequelize; monorepo/multi-DB support — [README](https://github.com/ts-safeql/safeql), [site](https://safeql.dev)
- pgTyped (`adelsz/pgtyped`): TypeScript, MIT, 3,283 stars, pushed 2026-12-02 (active) — gh api
- sqlc (`sqlc-dev/sqlc`): Go, MIT, 18,583 stars, pushed 2026-12-03; `sqlc-dev/sqlc-gen-typescript` 522 stars, no license in metadata, last push 2024-11-26 (stale for ~2 years) — gh api
- libpg_query (`pganalyze/libpg_query`): BSD-3-Clause, 1,495 stars, pushed 2026-12-04, the C extraction of the Postgres parser; `pganalyze/pg_query` (Ruby binding) 887 stars, BSD-3-Clause — gh api. Provides normalization and fingerprinting (prosopite uses it).
- `supabase-community/postgres-language-server` (Rust, MIT, 5,265 stars, pushed 2026-12-04): Postgres LSP with linting, type-checking against a DB — gh api (description "A Language Server for Postgres")
- `ts-morph/ts-morph` repo path not found with the owner/name tried (404); not verified.
- Drizzle `.comment()` (sqlcommenter) is the in-band mechanism to tag queries — see section 1 — [docs](https://orm.drizzle.team/docs/sql-comments)

### Inferences
- Static extraction of Drizzle queries is feasible but partial: `db.select().from(t).where(...)` chains can be parsed with the TypeScript compiler API to find the call expression's file:line, but the resulting SQL depends on runtime values and dynamic builders. Realistic design: use AST only to enumerate repository methods and their file:line, and get actual SQL via `toSQL()`/logger at runtime, then join on normalized SQL (libpg_query fingerprint) or on a `.comment()` tag set from the method name.
- SafeQL's technique (parse template literal, send to DB with `PREPARE`/describe to get types) can be reused to validate captured SQL, but is redundant if khazad already executes queries.

### Gaps
- Not verified: whether `pg_stat_statements` preserves comments for join-back; ts-morph repo metadata; postgres.js tooling; any existing AST extractor for Drizzle (none found, search not exhaustive).

## Deterministic test data at scale: seeding, subsetting, distributions

### Takeaway
drizzle-seed gives deterministic data with manually declared skew only. Snaplet Seed's npm package is frozen (2024) under FSL-1.1-MIT and a community fork `supabase-community/seed` (MIT) is maintained; subsetting tools exist (Jailer active, condenser/pg_sample slow-moving, Replibyte GPL). No tool found that synthesizes data from `pg_stats`.

### Cited Findings
- drizzle-seed: see section 1 (seed number, versioned generators, weightedRandom, `with` child counts).
- `@snaplet/seed` 0.98.0, license FSL-1.1-MIT, last npm publish 2024-08-14 — npm. `supabase-community/seed`: TypeScript, MIT, 794 stars, pushed 2026-10-01, described as "Automatically seed your database with production-like dummy data based on your schema" — gh api. That it is the open-source continuation of Snaplet Seed is inferred (the original `supabase-community/snaplet-seed` path returned 404); not confirmed from an announcement.
- Jailer (`Wisser/Jailer`): Java, Apache-2.0, 3,224 stars, pushed 2026-11-27, database subsetting and relational data browsing (active) — gh api
- pg_sample (`mla/pg_sample`): Perl, no license detected in GitHub metadata, 355 stars, pushed 2025-11-23 — gh api
- Tonic Condenser (`TonicAI/condenser`): Python, MIT, 337 stars, pushed 2025-07-28 — gh api
- Replibyte (`Qovery/Replibyte`): Rust, GPL-3.0, 4,420 stars, last push 2025-08-08 (inactive for >1 year) — gh api
- Other monitoring references: pgBadger (`darold/pgbadger`, Perl, PostgreSQL license, 4,080 stars, pushed 2026-12-04), PgHero (`ankane/pghero`, Ruby, MIT, 8,966 stars, pushed 2026-11-20), PEV2 plan visualizer (`dalibo/pev2`, TypeScript, PostgreSQL license, 3,623 stars, pushed 2026-11-20) — gh api

### Inferences
- For realistic distributions, khazad would have to generate `weightedRandom`/`with` refinements itself from `pg_stats` (`n_distinct`, `most_common_vals/freqs`, `histogram_bounds`, `correlation`) and row counts from `pg_class.reltuples`, then call drizzle-seed with a fixed `seed` and pinned `version`; drizzle-seed's `weightedRandom` covers MCV-style skew and `with` weights cover fan-out distributions, but not correlated columns or histograms directly (would need `valuesFromArray` with weights).
- Replibyte's GPL-3.0 and condenser's low activity make Jailer the only active subsetting option worth borrowing ideas from; none are needed if synthetic data is the goal.

### Gaps
- No tool found that builds synthetic data from `pg_stats` (search not run on this specifically).
- Snaplet shutdown/open-sourcing story not sourced; `supabase-community/seed` lineage unconfirmed.
- Stars and last activity for Jailer's fork lineage and pg_sample license not checked in the repos' LICENSE files.
