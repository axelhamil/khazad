# khazad roadmap

Phases P0 (done) then waves 1 to 10. 41 tickets in `tickets/`, each gets its own implementation plan at execution time. Source analysis: [research report](../research/report.md) and the gap with a comparable packaged AI tool (entry commands, knowledge on demand, project state and diff, config, adversarial verifier, distribution, MCP, coverage, real-app eval, governance).

## Decisions on the ticket set

- KZD-19 split: call sites (19) and N+1 by fingerprint and data scale (25, needs 19 and the seed 20).
- KZD-08 split: deterministic `verify` (08) and the adversarial `sql-verifier` agent (26); the stored verdict is the verifier's, so autopilot (07) needs both.
- No merges: every S ticket can be reviewed alone.
- KZD-06 ships three commands; `/khazad-autopilot` arrives with 07 and `/khazad-pr` moves to `--fail-on new` with 03 (hence 03 depends on 06).
- KZD-10 depends on 12: the action runs the published CLI at a pinned version instead of rebuilding the monorepo in the user's job.
- KZD-18 depends on 19, not the reverse: both need the located-finding path and the SARIF uri fix, which live in 19.
- KZD-19 is not a hard dependency of 03: diff works on fingerprints, locations only make it better.
- KZD-12 depends on 23 so the first published artifact is leak-checked.
- KZD-21 depends on 18 for the shared Drizzle AST scan.
- Security (owner request after the first draft): 27 audits roles, grants, functions and extensions from the catalog, 28 catches Drizzle footguns (lost filters, unbounded writes, mass assignment), 29 lints migrations for security regressions, 30 runs them all as `khazad security` and `/khazad-security`; 22 depends on 30 so the real-app eval measures security too.
- Prisma (owner request after open sourcing): KZD-31 adds a Prisma module next to Drizzle, measurement and `@@index` rendering; security rules stay Drizzle only.
- Autopilot alone (owner request after 0.1.0): KZD-36 spawns the agent CLI headless at each hook, so `khazad autopilot` runs to the report without a harness session around it.
- Plugins (owner request after 0.1.1): KZD-37 installs khazad once inside the harness, agents and CLI at one version, updated by the harness; `khazad install` stays for Codex and manual setups.
- Writes (owner request, top priority): KZD-38 measures, optimizes and verifies INSERT, UPDATE, DELETE, MERGE and row locks like reads, and refuses a live or managed server behind a local URL, since those statements run for real.
- Methods against the state of the art (owner request after 0.1.1): KZD-39 makes `advise-index` try the equality, sort, range column order next to range first, the measure decides.
- Sound verdicts (owner request after 0.1.1): KZD-40 makes a verdict see spills, slowdowns and tiny counts, judge only the generic plan the server picks, and measure values that exist.
- MCP for everyone (owner request after 0.1.1): KZD-41 ships the server of KZD-14 in the npm package and adds the check that keeps CLI, MCP, prompts and docs in step.
- Every ticket that adds a rule depends on 04 (the fiche check), so 04 sits in wave 1; 17 follows it in wave 2.

## Phases

- Phase 1: Foundations with no dependency: config, rule catalog, call sites, report rendering, command generation, governance and the P0 cleanup. Unblocks everything else.
- Phase 2: State, deterministic verify, on-demand prompt, detection work (plan gate, schema health, migration lint, Drizzle security rules, catalog security audit, seed), MCP, distribution plumbing.
- Phase 3: Diff and PR semantics, the verifier agent, tenant and RLS checks, N+1 by scale, Drizzle footguns and migration security.
- Phase 4: Orchestration and CI: autopilot, the GitHub Action and `khazad security`.
- Phase 5: Proof: eval on a real app and the end-to-end agent eval.
- Phase 6: One command to the report, one install in the harness: the autopilot drives the agent CLI itself, the plugins keep khazad up to date.
- Phase 7: Writes measured, fixed and proved like reads, and methods checked against the state of the art, each gap proved by a planted defect. Any MCP client: the server from npm, every surface in step.

## Tickets

| Id | Title | Epic | Size | Depends on | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- |
| KZD-01 | [khazad.config.ts and khazad init](tickets/KZD-01-project-config.md) | E1 | M | none | 1 | done |
| KZD-02 | [Project state .khazad/ (baseline and run ledger)](tickets/KZD-02-project-state.md) | E1 | M | KZD-01 | 2 | done |
| KZD-03 | [khazad diff and baseline-aware --fail-on new](tickets/KZD-03-diff-and-fail-on-new.md) | E1 | M | KZD-02, KZD-06 | 3 | done |
| KZD-04 | [Rule catalog: one fiche per rule id and khazad rules](tickets/KZD-04-rule-catalog.md) | E2 | M | none | 1 | done |
| KZD-05 | [Agent prompt loads fiches on demand with a token budget](tickets/KZD-05-on-demand-agent-prompt.md) | E2 | M | KZD-04 | 2 | done |
| KZD-06 | [Harness-agnostic slash commands and unified install](tickets/KZD-06-harness-commands.md) | E3 | M | none | 1 | done |
| KZD-07 | [khazad autopilot: resumable deterministic pipeline](tickets/KZD-07-autopilot.md) | E3 | L | KZD-01, KZD-02, KZD-06, KZD-08, KZD-09, KZD-26 | 4 | done |
| KZD-08 | [khazad verify: deterministic checks on a proposed fix](tickets/KZD-08-verify-deterministic.md) | E4 | L | KZD-01 | 2 | done |
| KZD-09 | [Report templates: markdown report and PR comment](tickets/KZD-09-report-templates.md) | E5 | M | none | 1 | done |
| KZD-10 | [GitHub Action: PR check against a service Postgres](tickets/KZD-10-github-action.md) | E5 | M | KZD-03, KZD-09, KZD-12 | 4 | done |
| KZD-11 | [Claude Code plugin marketplace manifest](tickets/KZD-11-claude-plugin-marketplace.md) | E6 | S | KZD-06 | 2 | done |
| KZD-12 | [npm trusted publishing of the CLI, npx and install script](tickets/KZD-12-npm-publish.md) | E6 | M | KZD-23 | 2 | done |
| KZD-13 | [Docs site (GitHub Pages) from docs/ and the rule catalog](tickets/KZD-13-docs-site.md) | E6 | M | KZD-04, KZD-23 | 2 | done |
| KZD-14 | [apps/mcp: thin read-only MCP server](tickets/KZD-14-mcp-server.md) | E7 | M | KZD-01, KZD-04 | 2 | done |
| KZD-15 | [modules/migration-lint: drizzle-kit migration lint and lock table](tickets/KZD-15-migration-lint.md) | E8 | L | KZD-01, KZD-04 | 2 | done |
| KZD-16 | [Schema health as contract findings with Drizzle fixes](tickets/KZD-16-schema-health-findings.md) | E8 | M | KZD-04 | 2 | done |
| KZD-17 | [Plan rules: buffers-based gate, pev2-inspired rules, documented thresholds](tickets/KZD-17-plan-rules-determinism.md) | E8 | M | KZD-04 | 2 | done |
| KZD-18 | [modules/security: Drizzle AST rules and CVE version ranges](tickets/KZD-18-security-rules.md) | E8 | L | KZD-04, KZD-19 | 2 | done |
| KZD-19 | [Call sites: Drizzle stack capture, file:line in findings and SARIF](tickets/KZD-19-call-sites.md) | E8 | L | none | 1 | done |
| KZD-20 | [Realistic seed generated from pg_stats](tickets/KZD-20-pg-stats-seed.md) | E8 | M | KZD-01 | 2 | done |
| KZD-21 | [Tenant predicate and RLS checks (static and catalog)](tickets/KZD-21-tenant-rls-checks.md) | E8 | M | KZD-01, KZD-04, KZD-18 | 3 | done |
| KZD-22 | [Eval on a real open-source Drizzle app and end-to-end agent eval](tickets/KZD-22-real-app-eval.md) | E9 | L | KZD-07, KZD-26, KZD-30 | 5 | done |
| KZD-23 | [CHANGELOG, CONTRIBUTING, RELEASING, doc-count check, leak-guard](tickets/KZD-23-governance.md) | E10 | M | none | 1 | done |
| KZD-24 | [P0 deferred minors cleanup](tickets/KZD-24-p0-minors-cleanup.md) | E10 | M | none | 1 | done |
| KZD-25 | [N+1 by fingerprint and data scale](tickets/KZD-25-n-plus-one-scale.md) | E8 | M | KZD-04, KZD-19, KZD-20 | 3 | done |
| KZD-26 | [Adversarial read-only sql-verifier agent](tickets/KZD-26-sql-verifier-agent.md) | E4 | M | KZD-05, KZD-08 | 3 | done |
| KZD-27 | [Database security audit from the catalog](tickets/KZD-27-database-security-audit.md) | E8 | M | KZD-01, KZD-04 | 2 | done |
| KZD-28 | [Drizzle security footguns: lost filters, unbounded writes, mass assignment](tickets/KZD-28-drizzle-footguns.md) | E8 | M | KZD-04, KZD-18 | 3 | done |
| KZD-29 | [Migration security lint](tickets/KZD-29-migration-security-lint.md) | E8 | S | KZD-04, KZD-15, KZD-27 | 3 | done |
| KZD-30 | [khazad security: one entry point, /khazad-security and the agent's security pass](tickets/KZD-30-security-entry-point.md) | E3 | M | KZD-05, KZD-06, KZD-09, KZD-18, KZD-21, KZD-27, KZD-28, KZD-29 | 4 | done |
| KZD-31 | [Prisma: emitted SQL, schema DDL and @@index fixes](tickets/KZD-31-prisma.md) | E8 | L | none | 2 | done |
| KZD-32 | [Terminal UI: a modern, animated human output](tickets/KZD-32-terminal-ui.md) | E5 | L | KZD-09 | 2 | done |
| KZD-33 | [Terminal UI polish: calm motion, lighter structure](tickets/KZD-33-tui-polish.md) | E5 | M | KZD-32 | 3 | done |
| KZD-34 | [Autopilot on statements normalized by pg_stat_statements](tickets/KZD-34-autopilot-normalized-statements.md) | E3 | M | KZD-07, KZD-22 | 5 | done |
| KZD-35 | [Real app false alarms: tenant scoping and Limit-cut estimates](tickets/KZD-35-real-app-false-alarms.md) | E8 | M | KZD-21, KZD-22 | 5 | done |
| KZD-36 | [Autopilot drives the agent CLI to the report](tickets/KZD-36-autopilot-agent.md) | E3 | L | KZD-07, KZD-34 | 6 | done |
| KZD-37 | [Harness plugins for OpenCode and Claude Code](tickets/KZD-37-harness-plugins.md) | E6 | L | KZD-11, KZD-12, KZD-36 | 6 | done |
| KZD-38 | [Writes are first class: measure, optimize and verify them](tickets/KZD-38-writes.md) | E8 | L | KZD-36, KZD-37 | 7 | done |
| KZD-39 | [Index advisor: the equality, sort, range order](tickets/KZD-39-sorted-index-candidate.md) | E8 | M | none | 7 | done |
| KZD-40 | [Sound verdicts: spills, slowdowns, real generic plans, real values](tickets/KZD-40-sound-verdicts.md) | E8 | L | KZD-38 | 7 | done |
| KZD-41 | [The MCP server, usable by anyone from npm](tickets/KZD-41-mcp-operational.md) | E7 | L | KZD-37, KZD-38 (`verify` on writes) | 7 | done |

## Later

Found by the review of 0.2.0, no ticket yet:

- Run summary rules testable without a server: `summarize`, `closestTo`, `triggerBuffers`, `metricsOf`, `medianOf`, `medianWal`, `planShape` and `trimPlan` are pure but private to `modules/measure/src/infrastructure/measure.ts`. Move them unchanged to `domain/run-summary.ts`, with tests of `medianWal` (full page images) and `triggerBuffers`.
- Verdict texts built from the constants: `domain/regression.ts` holds the limits, and `verdict.ts`, `verification.ts`, the help of `compare`, `verify` and `advise-index` and the contract retype them ("10 %", "4 blocks", "30 %"), so a changed limit would print a false reason.

Epics: E1 Project config and state, E2 Knowledge, E3 Workflows, E4 Verification, E5 Reporting and CI, E6 Distribution, E7 MCP, E8 Coverage, E9 Eval, E10 Governance.

## Dependency tree

```mermaid
graph TD
  KZD01["KZD-01 khazad.config.ts and khazad init"]
  KZD02["KZD-02 Project state .khazad/ (baseline and run ledger)"]
  KZD03["KZD-03 khazad diff and baseline-aware --fail-on new"]
  KZD04["KZD-04 Rule catalog: one fiche per rule id and khazad rules"]
  KZD05["KZD-05 Agent prompt loads fiches on demand with a token budget"]
  KZD06["KZD-06 Harness-agnostic slash commands and unified install"]
  KZD07["KZD-07 khazad autopilot: resumable deterministic pipeline"]
  KZD08["KZD-08 khazad verify: deterministic checks on a proposed fix"]
  KZD09["KZD-09 Report templates: markdown report and PR comment"]
  KZD10["KZD-10 GitHub Action: PR check against a service Postgres"]
  KZD11["KZD-11 Claude Code plugin marketplace manifest"]
  KZD12["KZD-12 npm trusted publishing of the CLI, npx and install script"]
  KZD13["KZD-13 Docs site (GitHub Pages) from docs/ and the rule catalog"]
  KZD14["KZD-14 apps/mcp: thin read-only MCP server"]
  KZD15["KZD-15 modules/migration-lint: drizzle-kit migration lint and lock table"]
  KZD16["KZD-16 Schema health as contract findings with Drizzle fixes"]
  KZD17["KZD-17 Plan rules: buffers-based gate, pev2-inspired rules, documented thresholds"]
  KZD18["KZD-18 modules/security: Drizzle AST rules and CVE version ranges"]
  KZD19["KZD-19 Call sites: Drizzle stack capture, file:line in findings and SARIF"]
  KZD20["KZD-20 Realistic seed generated from pg_stats"]
  KZD21["KZD-21 Tenant predicate and RLS checks (static and catalog)"]
  KZD22["KZD-22 Eval on a real open-source Drizzle app and end-to-end agent eval"]
  KZD23["KZD-23 CHANGELOG, CONTRIBUTING, RELEASING, doc-count check, leak-guard"]
  KZD24["KZD-24 P0 deferred minors cleanup"]
  KZD25["KZD-25 N+1 by fingerprint and data scale"]
  KZD26["KZD-26 Adversarial read-only sql-verifier agent"]
  KZD27["KZD-27 Database security audit from the catalog"]
  KZD28["KZD-28 Drizzle security footguns"]
  KZD29["KZD-29 Migration security lint"]
  KZD30["KZD-30 khazad security entry point"]
  KZD31["KZD-31 Prisma"]
  KZD32["KZD-32 Terminal UI"]
  KZD33["KZD-33 Terminal UI polish"]
  KZD34["KZD-34 Autopilot on normalized statements"]
  KZD35["KZD-35 Real app false alarms"]
  KZD36["KZD-36 Autopilot drives the agent CLI"]
  KZD37["KZD-37 Harness plugins"]
  KZD38["KZD-38 Writes are first class"]
  KZD39["KZD-39 Index advisor sort before range"]
  KZD40["KZD-40 Sound verdicts"]
  KZD41["KZD-41 MCP server from npm"]
  KZD01 --> KZD02
  KZD02 --> KZD03
  KZD06 --> KZD03
  KZD04 --> KZD05
  KZD01 --> KZD07
  KZD02 --> KZD07
  KZD06 --> KZD07
  KZD08 --> KZD07
  KZD09 --> KZD07
  KZD26 --> KZD07
  KZD01 --> KZD08
  KZD03 --> KZD10
  KZD09 --> KZD10
  KZD12 --> KZD10
  KZD06 --> KZD11
  KZD23 --> KZD12
  KZD04 --> KZD13
  KZD23 --> KZD13
  KZD01 --> KZD14
  KZD04 --> KZD14
  KZD01 --> KZD15
  KZD04 --> KZD15
  KZD04 --> KZD16
  KZD04 --> KZD17
  KZD04 --> KZD18
  KZD19 --> KZD18
  KZD01 --> KZD20
  KZD01 --> KZD21
  KZD04 --> KZD21
  KZD18 --> KZD21
  KZD07 --> KZD22
  KZD26 --> KZD22
  KZD04 --> KZD25
  KZD19 --> KZD25
  KZD20 --> KZD25
  KZD05 --> KZD26
  KZD08 --> KZD26
  KZD01 --> KZD27
  KZD04 --> KZD27
  KZD04 --> KZD28
  KZD18 --> KZD28
  KZD04 --> KZD29
  KZD15 --> KZD29
  KZD27 --> KZD29
  KZD05 --> KZD30
  KZD06 --> KZD30
  KZD09 --> KZD30
  KZD18 --> KZD30
  KZD21 --> KZD30
  KZD27 --> KZD30
  KZD28 --> KZD30
  KZD29 --> KZD30
  KZD30 --> KZD22
  KZD09 --> KZD32
  KZD32 --> KZD33
  KZD07 --> KZD34
  KZD22 --> KZD34
  KZD21 --> KZD35
  KZD22 --> KZD35
  KZD07 --> KZD36
  KZD34 --> KZD36
  KZD11 --> KZD37
  KZD12 --> KZD37
  KZD36 --> KZD37
  KZD36 --> KZD38
  KZD37 --> KZD38
  KZD38 --> KZD40
  KZD14 --> KZD41
  KZD37 --> KZD41
  KZD38 --> KZD41
```

## Topological order

Tickets in one wave are independent and can run in parallel.

```text
Wave 1: KZD-01, KZD-04, KZD-06, KZD-09, KZD-19, KZD-23, KZD-24
Wave 2: KZD-02, KZD-05, KZD-08, KZD-11, KZD-12, KZD-13, KZD-14, KZD-15, KZD-16, KZD-17, KZD-18, KZD-20, KZD-27, KZD-31, KZD-32
Wave 3: KZD-03, KZD-21, KZD-25, KZD-26, KZD-28, KZD-29, KZD-33
Wave 4: KZD-07, KZD-10, KZD-30
Wave 5: KZD-22
Wave 6: KZD-34, KZD-35
Wave 7: KZD-36
Wave 8: KZD-37, KZD-39
Wave 9: KZD-38
Wave 10: KZD-40, KZD-41
```

Critical path (5 waves): KZD-01 or KZD-04, then 08 or 05, then 26, then 07, then 22.

## Later

Ideas of the methods review, no ticket yet:

- Index selection across the top statements in the autopilot: the Extend algorithm on HypoPG, weighted by calls, then each winner measured.
- Proposals to drop an index replanned without it (`hypopg_hide_index`).
- `bloat` counts dead tuples, not wasted space: `pgstattuple_approx` when installed, else another name for the finding.
- Advice on HOT updates and `fillfactor`: KZD-38 reports the HOT share without a verdict.

## Rules for every ticket

- Detection tickets add a planted defect and a control to `bench/`, `pnpm bench:run` stays at 0 false alarm and 0 false keep.
- The full chain stays green (pre-push list in `AGENTS.md`).
- A change that weakens a guarantee updates `SECURITY.md`, `--help` and the agent prompt in the same commit.
