# AI and LLM driven PostgreSQL optimization: landscape (as of 2026-12-04)

Stars and push dates come from the GitHub API, queried on 2026-12-04 (cited as "GitHub API"). Research stopped at the tool budget; unverified items are in Gaps.

## Open source agents and MCP servers (inventory)

### Takeaway
The closest open source peers are Postgres MCP Pro (MIT, active, the best deterministic-tools/LLM split), pg-aiguide and Supabase MCP (knowledge and advisors), and Dexter (non-LLM automatic indexer). Xata Agent, the most "agent" like OSS project, is archived as of 2026-12. The proof side (before/after measured, PR level) is mostly in closed products (Datadog, pganalyze). No OSS project combines TS ORM awareness, measured proof and CI.

### Cited Findings
- **Postgres MCP Pro** (crystaldba/postgres-mcp), MIT, 3519 stars, last push 2026-11-30, latest GitHub release v0.3.0 dated 2025-05-16, so the repo is active without recent tagged releases — [GitHub API](https://github.com/crystaldba/postgres-mcp)
  - Tools: `explain_query` (accepts hypothetical indexes), `get_top_queries` (pg_stat_statements), `analyze_workload_indexes`, `analyze_query_indexes` (max 10 queries), `analyze_db_health`, `execute_sql`, schema tools — [README](https://raw.githubusercontent.com/crystaldba/postgres-mcp/main/README.md)
  - Index tuning is deterministic: workload from pg_stat_statements, candidate indexes from SQL parsing (filters, joins, group by, sort), greedy search adapted from the Microsoft DTA "Anytime algorithm", cost via hypopg what-if, stops at a 10 % minimum gain or time budget, Pareto cost/benefit rule (default max 10x space for 100x speedup) — [README](https://raw.githubusercontent.com/crystaldba/postgres-mcp/main/README.md)
  - Parameters for plan generation are sampled from table statistics (not generic plans, which have limits on LIKE) — same README. This is the same idea as khazad's "params from pg_stats".
  - Shows plan before/after per search round to give the LLM context; has an experimental LLM index tuner (OPRO style: LLM proposes, hypopg scores, feedback loop) needing an OpenAI key — same README
  - Guardrails: restricted mode = read-only transaction + execution time limit; SQL parsed with pglast to reject COMMIT/ROLLBACK (escape from read-only transaction); SSE/streamable HTTP transports have no authentication — same README
  - Limits: multicolumn index permutation is chosen at random (one per set), every query weighted equally, hypopg estimates only (no real execution), no TS ORM awareness; pganalyze's table rates its maintenance status "Unclear" — [pganalyze blog](https://pganalyze.com/blog/mcp-server-public-preview)
  - Testing: says it is building "AI-generated adversarial workloads"; no published benchmark found — README
- **Xata Agent** (xataio/agent), Apache-2.0, TypeScript/Next.js, 1093 stars, **archived**, last push 2026-04-20 — [GitHub API](https://github.com/xataio/agent), [description](https://xata.io/open-source/xata-agent). Playbooks + tools, monitors health and proposes fixes, supports several LLM providers and Ollama; stores state in a Postgres. ClickHouse announced the acquisition of Xata on 2026-11-09 — [Dealroom](https://app.dealroom.co/news/note/clickhouse-buys-xata-to-pull-ai-data-workloads-onto-one-platform). The archived flag is from the API; I did not find an official statement linking it to the acquisition (archive predates it, April vs November).
- **Supabase MCP** (supabase/mcp, formerly supabase-community/supabase-mcp), Apache-2.0, 3033 stars, push 2026-12-04 — [GitHub API](https://github.com/supabase/mcp). `get_advisors` (type security or performance) runs lints against the live schema (unindexed foreign keys, inefficient RLS, duplicate indexes) — [Supabase docs](https://supabase.com/docs/guides/observability/advisors). Lints come from `supabase/splinter` (PostgreSQL license, 295 stars, push 2026-11-27) — [GitHub API](https://github.com/supabase/splinter). Docs show a read-only "Performance monitor" agent that does not create indexes or rewrite queries — [Supabase docs](https://supabase.com/docs/guides/observability/automate-with-agents/performance).
- **supabase/index_advisor** (PostgreSQL license, 1710 stars, push 2026-10-28): `index_advisor(query text)` returns CREATE INDEX statements, evaluated via virtual indexes; does not test GIN/GiST or extension indexes — [GitHub API](https://github.com/supabase/index_advisor), [docs](https://supabase.com/docs/guides/database/extensions/index_advisor). I found no direct MCP tool for it.
- **pg-aiguide** (timescale/pg-aiguide), Apache-2.0, 1892 stars, push 2026-12-02; "MCP server and Claude plugin for Postgres skills and documentation" to make AI tools generate better PostgreSQL code — [GitHub API](https://github.com/timescale/pg-aiguide). It is knowledge/skills, not an optimizer with measurement (based on the description only; README not read).
- **Neon MCP** (neondatabase/mcp-server-neon), MIT, 668 stars, push 2026-12-04; Management API and database access — [GitHub API](https://github.com/neondatabase/mcp-server-neon). Optimization features not verified.
- **pgEdge AI DBA Workbench** (pgEdge/ai-dba-workbench), PostgreSQL license, 51 stars, push 2026-12-03; monitoring combining traditional and AI. **pgedge-postgres-mcp**, PostgreSQL license, 253 stars, READ ONLY TRANSACTION — [GitHub API](https://github.com/pgEdge/ai-dba-workbench), [pganalyze table](https://pganalyze.com/blog/mcp-server-public-preview)
- **pg_sage** (jasonmassie01/pg_sage), AGPL-3.0, 17 stars, push 2026-11-27; Go binary agentic DBA for PG 14-18, "LLM-powered actions" — [GitHub API](https://github.com/jasonmassie01/pg_sage). A LinkedIn post claims it starts read-only and earns autonomy from verified results (single secondary source).
- **DBHub** (bytebase/dbhub), MIT, 4062 stars: generic multi-DB MCP; pganalyze says its safety is a keyword check that does not stop writes via CTEs/functions — [GitHub API](https://github.com/bytebase/dbhub), [pganalyze](https://pganalyze.com/blog/mcp-server-public-preview)
- **Dexter** (ankane/dexter), MIT, 2094 stars, push 2026-11-20: "automatic indexer for Postgres", non-LLM, hypothetical indexes — [GitHub API](https://github.com/ankane/dexter). **HypoPG** 1760 stars, push 2026-11-08 — [GitHub API](https://github.com/HypoPG/hypopg).
- **PerfEvolve** (ISCAS-OSLab), 7 stars, push 2026-05-25: executable "skills" for LLM agents doing server parameter tuning on PostgreSQL; claims up to 35.2 % over documentation-driven baselines on TPC-C and TPC-H — [arXiv 2605.19988](https://arxiv.org/abs/2605.19988), [GitHub API](https://github.com/ISCAS-OSLab/PerfEvolve)
- **postgres-ai/postgresai**, Apache-2.0, 143 stars, push 2026-12-04, "observability built for humans and AI agents" — [GitHub API](https://github.com/postgres-ai/postgresai) (content not read).
- Migration safety linters, no LLM, useful as the "deterministic" PR-check pattern: **Squawk** (Apache-2.0, 1294 stars, push 2026-12-03), **Eugene** (MIT, 66 stars, push 2026-03-11) — [GitHub API](https://github.com/sbdchd/squawk), [GitHub API](https://github.com/kaaveland/eugene)

### Inferences
- Postgres MCP Pro is the reference peer: same philosophy as khazad ("deterministic tools + LLM"), but its proof is estimated cost (hypopg) and it stops at index recommendation; khazad's measured keep/reject verdicts on buffers and rule-id findings go beyond it.
- A standalone OSS project would be differentiated by (a) real-execution verdicts and (b) ORM/PR integration, not by the MCP wrapper itself, which is commoditized (3 MIT/Apache servers above 600 stars).
- Xata Agent's archival, with 1093 stars, is a warning that an OSS "monitoring agent" without a business behind it does not last; the no-LLM Dexter, by contrast, is still maintained.

### Gaps
- Stars/activity for dbtune's OSS parts, if any: `dbtune/dbtune-agent` returned 404 on GitHub; I could not confirm a public repo.
- pg-aiguide and Neon MCP internals (what they verify) not read.
- Claude Code / Cursor skills or agents for PostgreSQL optimization (beyond pg-aiguide): no dedicated search done.
- No GitHub search for generic "LLM SQL optimizer" repos returned usable output (command printed nothing); the long tail of small projects is not inventoried.
- Hacker News discussions not searched.

## Closed and commercial products

### Takeaway
Commercial players converge on "deterministic collection + analysis, proof by simulation or benchmark, then PR or Slack". Datadog (disposable DB benchmark, opens PR) and pganalyze (Query Advisor rules, Workbooks, MCP over stats only) are the references. OtterTune is gone.

### Cited Findings
- **Datadog Bits Database Optimization** (closed, part of Database Monitoring; pricing not retrieved): selects slow queries from DBM telemetry, benchmarks the original and rewrite in a fresh database instance inside Datadog's infrastructure (so no write access to the customer DB), surfaces a rewrite only if faster on the customer's schema and data shape, recommends an index only if it changes the plan, then Bits AI uses the APM span to find the owning service/repo and opens a pull request — [Datadog docs](https://docs.datadoghq.com/database_monitoring/bits_database_optimization/). A blog "how Bits Database Optimization proves a query rewrite is faster" exists (June 2026), not read — [Datadog blog](https://www.datadoghq.com/blog/how-bits-database-optimization-proves-a-query-rewrite-is-faster/).
- **pganalyze** (closed; free trial; SOC 2 Type 2; plans Scale/Enterprise; pricing figures not retrieved):
  - Query Advisor (GA 2025-09-29): continuous analysis of EXPLAIN plans from auto_explain (needs `log_analyze` and JSON format); rule-based patterns (inefficient nested loops, wrong index on ORDER BY + LIMIT, later OR to UNION, work_mem); suggests rewrites (MATERIALIZED CTE, `ORDER BY created_at + 0`); the post says GenAI analysis "is too expensive to run continuously" and positions Query Advisor as encoded expert knowledge — [pganalyze blog](https://pganalyze.com/blog/query-advisor-ga). Rewrites use pg_query — [pganalyze blog](https://pganalyze.com/blog/rewriting-queries-with-pg-query) (title only).
  - MCP Server (public preview 2026-04-30): hosted, no direct DB connection, exposes curated stats; tools `get_query_stats`, `get_query_explains`, `get_checkup_status`, `run_index_selection`, `get_query_explain_from_trace` (links OpenTelemetry trace to plan); basic vs full read access, PII filtering in the collector; 100 tool calls/hour per server; Notion and Robinhood cited as users; roadmap: let AI tools use Workbooks to test query variants with EXPLAIN ANALYZE — [pganalyze blog](https://pganalyze.com/blog/mcp-server-public-preview)
  - Argues generic Postgres MCPs leak PII, lack history, and load production — same blog.
- **DBtune** (closed commercial; AWS Marketplace listing $150 per vCore per year): agent beside the DB doing server-parameter tuning; version 4.0 adds index optimization and autovacuum monitoring; vendor-reported 10.8x improvement for one customer — [Kangaroot listing](https://kangaroot.net/node/346), [IT Brief](https://itbrief.co.uk/story/dbtune-4-0-adds-index-tuning-to-postgresql-optimisation), [Blocks & Files](https://www.blocksandfiles.com/data-management/2026/10/07/dbtune-autonomous-optimization-blows-postgresql-bottlenecks-away/5301616)
- **Aiven AI Database Optimizer** (closed, powered by EverSQL which Aiven acquired 2023-11-21; free in early availability at launch, current pricing unverified): index and SQL rewrite suggestions from workload, metadata, supporting structures; no documented automated PR step — [Aiven press](https://aiven.io/press/aiven-releases-ai-database-optimizer), [Aiven docs](https://aiven.io/docs/products/postgresql/howto/ai-insights)
- **OtterTune**: a competitor (DBtune) blog says it ceased operations; no official announcement or acquisition found — [DBtune blog](https://db-tune-website-9y32357y6-konsalexs-projects.vercel.app/blog/ottertune) (date not visible).
- **Xata** itself (platform) now owned by ClickHouse (announced 2026-11-09), branching/agent tier planned — [Dealroom](https://app.dealroom.co/news/note/clickhouse-buys-xata-to-pull-ai-data-workloads-onto-one-platform)

### Inferences
- Only Datadog closes the full loop "find, prove by benchmark, open PR", and only for its customers. This is the product bar for the standalone project's PR story.
- pganalyze's stance (stats only, no raw data, rule-driven advisors) shows the market values privacy and determinism; matches khazad's design.

### Gaps
- Datadog and pganalyze pricing, exact benchmark method (number of runs, variance) not read.
- dbtune, Aiven, Neon AI features not verified past marketing.

## Research: LLMs for query rewrite and index tuning

### Takeaway
Research shows LLMs can find big wins but with high variance, and every serious system adds an external verifier (rule whitelist, counterexample loop, optimizer cost, or real execution). The most recent independent evaluation (SQL Server, 2026) finds LLM index picks often worse than a classical advisor on estimated cost.

### Cited Findings
- **LLM-R2** (PVLDB 2024): the LLM chooses among predefined rewrite rules applied by an existing rewrite engine, with a contrastive model selecting in-context demonstrations; equivalence is guaranteed by construction because only rules are applied — [arXiv 2404.12872](https://arxiv.org/html/2404.12872v1); code repo DAMO-NLP-SG/LLM-R2 has 58 stars, no license, last push 2024-11-26 — [GitHub API](https://github.com/DAMO-NLP-SG/LLM-R2)
- **GenRewrite** (arXiv 2403.09060): natural language rewrite rules reused across workloads; counterexample-guided loop corrects wrong rewrites; notes LLM rewrites lack guaranteed accuracy and off-the-shelf equivalence checkers cover only a subset; on TPC-DS at the 2x threshold, 25 improved queries, 1.35x more than LLM baselines (v3 abstract) — [arXiv](https://arxiv.org/pdf/2403.09060)
- **QUITE** (arXiv 2506.07675): rewrite "beyond rules" with LLM agents; defines equivalence as same result for any valid DB instance — [arXiv](https://arxiv.org/pdf/2506.07675) (abstract-level only)
- **LLMIdxAdvis / LLMIA** (arXiv 2503.07884): index recommendation as sequence-to-sequence; v2 renamed LLMIA, in-context learning with iterative database feedback; evaluated on 3 OLAP and 2 real-world benchmarks; repo 17 stars, no license, push 2026-03-20 — [arXiv](https://arxiv.org/html/2503.07884v1), [GitHub API](https://github.com/XinxinZhao798/LLMIA)
- **λ-Tune** (arXiv 2411.03500, Giannakouris and Trummer): LLM generates whole configuration scripts (parameters and physical design) from a large context document; evaluated on PostgreSQL and MySQL — [arXiv](https://arxiv.org/pdf/2411.03500)
- **Evaluating LLM-driven index tuning on SQL Server** (arXiv 2603.09181, Microsoft; v3 2026-07-27): on industrial benchmarks and real enterprise workloads, LLMs sometimes beat DTA in execution time but have high variance and are often substantially worse in optimizer-estimated cost, making it hard to plug LLMs into cost-based advisors — [arXiv](https://arxiv.org/abs/2603.09181)
- **PerfEvolve** (arXiv 2605.19988): agent skills for PostgreSQL parameter tuning with version-consistency verification, workload profiling, joint multi-parameter optimization; TPC-C and TPC-H — [arXiv](https://arxiv.org/abs/2605.19988)
- **DB-GPT / D-Bot** (TsinghuaDatabaseGroup/DB-GPT, "LLM based diagnosis system", arXiv 2312.01454): Apache-2.0, 712 stars, push 2025-12-27 — [GitHub API](https://github.com/TsinghuaDatabaseGroup/DB-GPT). Method and benchmark details not retrieved.

### Inferences
- Verification ladder seen in the literature: rule whitelist (LLM-R2) < counterexample/equivalence loop (GenRewrite) < optimizer cost (hypopg, DTA) < real execution. khazad's keep/reject on buffers is at the top; the Microsoft result argues that estimated cost alone is not reliable, which supports measured verdicts.
- High variance of LLM index picks justifies the "LLM proposes, deterministic gate disposes" pattern, and repeated runs/seeding as a reproducibility requirement.
- Benchmarks used by these papers are TPC-H/TPC-DS/JOB-style plus proprietary workloads; none targets ORM-generated queries.

### Gaps
- LLM-R2 numbers, LLM-R2/GenRewrite benchmark lists beyond TPC-DS, D-Bot's evaluation, "Can LLMs be DBAs" paper not read (search budget).
- No published benchmark for evaluating an agent end to end on Postgres optimization (beyond these papers' own sets) was found.

## Design patterns and evaluation

### Takeaway
Consistent patterns: deterministic collectors and algorithms for facts and search, LLM for reading and choosing, read-only transactions plus statement parsing for safety, hypothetical indexes for cheap screening, and a disposable copy for real measurement. Evaluation harnesses for optimizer agents are an open space.

### Cited Findings
- Deterministic/LLM split stated explicitly by Postgres MCP Pro: "deterministic health checks vs unrepeatable LLM-generated health queries; principled indexing search vs gen-AI guesses; simulates improvements" — [README](https://raw.githubusercontent.com/crystaldba/postgres-mcp/main/README.md)
- Read-only guard weaknesses compared across MCPs: READ ONLY TRANSACTION (+ multi-statement check) protects against writes; keyword checks do not (CTEs with writes, DO blocks, functions) — [pganalyze table](https://pganalyze.com/blog/mcp-server-public-preview)
- Disposable environment for proof: Datadog benchmarks in a fresh instance so no write access is needed — [Datadog docs](https://docs.datadoghq.com/database_monitoring/bits_database_optimization/)
- Data minimization: pganalyze serves stats only, redacts parameters, EXPLAIN plans embed real parameter values so plans are withheld at basic access — [pganalyze blog](https://pganalyze.com/blog/mcp-server-public-preview)
- Self-test approach of Postgres MCP Pro: AI-generated adversarial workloads (no published results) — [README](https://raw.githubusercontent.com/crystaldba/postgres-mcp/main/README.md)
- Hypothetical index limits: no GIN/GiST/extension indexes in Supabase index_advisor — [docs](https://supabase.com/docs/guides/database/extensions/index_advisor)

### Inferences
- khazad's pieces (rule ids, params from pg_stats, buffers verdicts) map to best practice; what is rare is publishing them as a stable machine-readable contract (JSON schema of findings/verdicts) that any agent, CI or MCP client can consume.
- A reproducible eval harness (fixed seeds, schema+data generators, known planted defects, scoring by verified speedup and by false-keep rate) would itself be a differentiator and a credibility asset for a standalone OSS project.

### Gaps
- No existing optimizer-agent benchmark (TPC-H/JOB driven, with score definitions) was found in the budget; needs a dedicated search (e.g. "text-to-SQL optimization benchmark", BIRD-style efficiency tracks).
- Reproducibility practices of the tools (seeds, warmups, variance handling) not documented in sources read.

## Market gap: TypeScript ORMs, PR/CI, proof before merge

### Takeaway
I found no tool aimed at Drizzle or Prisma users that detects query regressions on a PR and proves gains with measured data before merge; the nearest pieces are generic (Squawk/Eugene for migrations, Datadog for PR after production telemetry, CodSpeed for app benchmarks).

### Cited Findings
- A search for Drizzle/Prisma query-performance CI tooling found only Prisma's internal CodSpeed benchmark in CI (runs on every push to main and on PRs, compared to baseline), type-check benchmarks, and Drizzle's runtime benchmark repo; nothing doing EXPLAIN-based PR checks — [Prisma benchmarking guide](https://glama.ai/mcp/servers/@prisma/prisma/blob/cb5e8a1156c6f30683554f29eb455bb1ff33074b/docs/benchmarking.md), [drizzle-benchmarks](https://github.com/drizzle-team/drizzle-benchmarks)
- Postgres MCP Pro's demo targets an SQLAlchemy ORM app, fixed through the agent, but without ORM-level mapping of findings — [README](https://raw.githubusercontent.com/crystaldba/postgres-mcp/main/README.md)
- Datadog maps a slow query back to code through APM spans and the linked repo to open a PR (needs Datadog APM + DBM) — [Datadog docs](https://docs.datadoghq.com/database_monitoring/bits_database_optimization/)
- Supabase advisors flag schema issues (unindexed foreign keys, duplicate indexes) but its performance agent example is read-only and does not apply changes — [Supabase docs](https://supabase.com/docs/guides/observability/automate-with-agents/performance)
- Drizzle ORM: Apache-2.0, 36,566 stars, push 2026-12-04 — a large user base — [GitHub API](https://github.com/drizzle-team/drizzle-orm)
- pganalyze notes teams building "GitHub PR check agents" on its GraphQL API, so the need exists but is served by internal tooling — [pganalyze blog](https://pganalyze.com/blog/mcp-server-public-preview)

### Inferences
- Gaps nobody fills well in OSS: (1) mapping a Drizzle query-builder call site to the SQL it emits and back, (2) a PR check that runs the changed queries against a seeded/branch DB with realistic stats and posts measured before/after (buffers, not just cost), (3) a keep/reject verdict contract that fails CI on regressions, (4) migration-aware index proposals emitted as drizzle-kit schema diffs (`index()` in schema) rather than raw SQL, (5) working without production telemetry, which Datadog/pganalyze require.
- Price/positioning: Datadog and pganalyze are paid and telemetry-based; an OSS CLI usable on a dev/CI database fills the left-of-production slot.

### Gaps
- No search of Prisma/Drizzle community tools beyond one query (e.g. Drizzle Studio features, `drizzle-kit` checks, Kysely/Prisma query-log analyzers, Prisma Optimize which is a hosted Prisma product); worth a follow-up.
- No data on user demand (HN, Reddit threads) for ORM-level performance CI.
