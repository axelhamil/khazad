# KZD-38 Writes are first class: measure, optimize and verify them

Epic E8 Coverage. Size L. Phase 7.

## Why

khazad measured reads. A slow UPDATE, a DELETE whose foreign key check scans a child table, or a row by row import was refused, left out of the autopilot, or kept on a row count alone. Writes run for real, so a wrong database costs more: a local URL can hide a tunnel to a live server.

## Scope

- INSERT, UPDATE, DELETE, MERGE, ON CONFLICT, a data modifying CTE and row locks on `explain`, `compare`, `verify`, `advise-index`, `investigate`, `drizzle --run`, `prisma --run`, `autopilot`, `statements` and `report`, behind `--write`.
- What the plan does not show: rows changed per table, HOT share, WAL, and the blocks read by foreign key checks and triggers.
- A rewritten write is kept only when it changes the same rows to the same content.
- The index a foreign key check lacks is found, measured and proposed.
- A live or managed server is refused after connecting (exit 3, no override).
- The autopilot takes writes by default; `--reads-only` leaves them out.

## Out of scope

- The read verdict, `generic_plan` and the read scenarios.
- `apps/mcp`: it stays read only here.
- Load, concurrency and batches committed apart.

## Methods

| Need | Method | Source | Kind |
| --- | --- | --- | --- |
| Measure a write | `EXPLAIN (ANALYZE, BUFFERS, WAL)`, then `ROLLBACK` | [sql-explain](https://www.postgresql.org/docs/current/sql-explain.html) | established |
| Time of foreign key checks and triggers | trigger lines of the plan | [using-explain](https://www.postgresql.org/docs/current/using-explain.html) | established |
| Deferred checks | `SET CONSTRAINTS ALL IMMEDIATE` | [sql-set-constraints](https://www.postgresql.org/docs/current/sql-set-constraints.html) | documented |
| Rows changed, HOT share | difference of the transaction counters around a run | [monitoring-stats](https://www.postgresql.org/docs/current/monitoring-stats.html), [storage-hot](https://www.postgresql.org/docs/current/storage-hot.html) | documented counters, raw numbers, no verdict |
| Blocks read by checks and triggers | blocks fetched in the transaction minus the plan's | [monitoring-stats](https://www.postgresql.org/docs/current/monitoring-stats.html) | ours: `auto_explain` gives them, to a superuser and in the log only |
| Index on the referencing columns | catalog check, then built and measured | [ddl-constraints](https://www.postgresql.org/docs/current/ddl-constraints.html), [Cybertec](https://cybertec-postgresql.com/en/index-your-foreign-key/) | established |
| Batch row by row writes | the repeated statement (`n_plus_one`) | [populate](https://www.postgresql.org/docs/current/populate.html) | established |
| Old and new rows of a write | statement triggers with transition tables | [plpgsql-trigger](https://www.postgresql.org/docs/current/plpgsql-trigger.html) | established |
| Values that change on each run | the baseline runs twice, what differs is noise | [Diffy](https://github.com/opendiffy/diffy) | its idea, on rows instead of HTTP responses |
| Two writes have the same effect | net old and new rows of the baseline, twice, and of the candidate | closest: [DQE, ICSE 2023](https://wsdou.github.io/papers/2023-icse-dqe.pdf) | ours |

Why ours: no tool found compares two PostgreSQL writes. [RegreSQL](https://github.com/boringSQL/regresql) compares outputs, [VeriEQL](https://arxiv.org/pdf/2403.03193) reads queries. The proof is in the bench: `write-rewrite-other-rows` (same count, other rows), `write-rewrite-other-value` and `write-rewrite-random-rows` are rejected; `write-rewrite-same-rows`, `write-rewrite-no-op-skipped` and `write-rewrite-volatile-column` are kept.

## Contract of `verify --write`

Same flags as a read (`--after-file`, `--index`, `--after-setup`, `--params`, `--setup`, `--tenant-column`) plus `--write`. In `checks`, `same_rows` carries `excluded` (columns that vary on every run, not compared) and the numbers `removed_rows_before`, `added_rows_before`, `removed_rows_after`, `added_rows_after`. An `inconclusive` `same_rows` on a rewrite gives `reject`.

## Acceptance criteria

- [x] Tests first: every write form, the capture, the advisor, the autopilot, the server guard, and the tables identical before and after verify and autopilot.
- [x] Each write form measured on PostgreSQL 18.
- [x] `pnpm bench:run`: 0 false alarm, 0 false keep with the write defects and their controls.
- [x] One `khazad autopilot --agent claude` run where a slow write reaches the report with its verdict.
- [x] README, `SECURITY.md`, `--help`, known limitations, fiches, agent prompts and `AGENTS.md` files updated.

## Depends on

- KZD-36: the autopilot drives the agents that get `--write`.
- KZD-37: the plugins carry the updated prompts.

## Touches

`modules/measure`, `modules/index-advisor`, `modules/autopilot`, `packages/pg` (server guard), `packages/kit`, `packages/contract`, `bench`, `fixtures`, `tools/agents`.
