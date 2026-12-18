# @modules/measure

explain, compare, investigate, verify. Exposes `query-measurer` (rendered explain and compare, bound to the drizzle module's `QueryMeasurer` port) and `index-measurer` (bound to the index advisor's `IndexMeasurer`), needs `EmittedQuerySource` (Drizzle snippets for `investigate --drizzle`).

- `services/` holds what commands and the root adapters share: query and option readers (`query-input.ts`), the comparison, the investigation. `index-measurer.ts` sits on services only; `query-measurer.ts` composes the explain and compare commands, since its port returns their rendered output.
- One comparison: `measureCandidate` (`services/comparison.ts`: baseline then candidate, two rolled-back transactions, `decide`) serves compare, drizzle and advise-index; `infrastructure/hypothetical.ts` is the one hypopg pass (setups and `--analyze` first, each index set planned alone).
- Dossier rules (`generic_plan_worse`, `n_plus_one`) are pure in `domain/dossier-rules.ts`.
- verify (`services/verification.ts`) sits on the same pieces: `verifyScenarios` (`infrastructure/param-mapping.ts`, one mapping loop with investigate's hot and cold, plus `largest_tenant`), `measureCandidate` per scenario, `genericWorse` on the candidate. Its check reasons hold no measured number (numbers go to `numbers`), so two runs give identical checks; `write_cost` (`infrastructure/write-cost.ts`) informs and never rejects.

- `infrastructure/measure.ts` isolates each EXPLAIN run in a savepoint so DML runs see the same state.
- Parameters: `PREPARE` + `EXECUTE` with server-quoted literals (`quote_literal`), so `plan_cache_mode` picks custom or generic; EXPLAIN with bound params also gives a custom plan on Bun.SQL but cannot force the generic one.
- Determinism: same repo + data = same dossier except timings. Setups run after `setseed(0.42)`; every list has a total order (`compareText`, never `localeCompare`); findings sort by node buffers, never by time (noisy); the node gate (`NODE_MIN_SHARE`) reads buffers and rows, never time, so node rules are reproducible; thresholds live in `FINDING_THRESHOLDS` and `docs/thresholds.md` (a test keeps them in sync). ANALYZE samples randomly above 30,000 rows (setseed does not drive it): seeds meant to be reproducible stay at or under that size, or (the eval fixtures, see `bench/AGENTS.md`) beat each threshold by an order of magnitude.
- `stale_stats` never trusts `n_mod_since_analyze` or `n_live_tup` alone: since PostgreSQL 15 a session flushes its pending counters after its own ANALYZE reset them, so a seed ending with ANALYZE leaves both inflated by its own writes. Stale = never analyzed, or more than 10 % modified and the table grew in pages (vs `relpages`), lost live rows (vs `reltuples`) by 10 %, or was vacuumed since the last analyze (`hasStaleStats`). Still missed or wrong:
  - CREATE INDEX after a bulk insert resets `relpages` and `reltuples` like VACUUM, without the vacuum timestamp: missed.
  - Updates that fit in existing pages (HOT with free space): no growth to see, missed.
  - Deletes after a same session seed: hidden by its inflated `n_live_tup`, missed.
  - A same session seed then VACUUM: fires until the next ANALYZE or autoanalyze.
  - After a run with `--analyze`, or a setup with ANALYZE or CREATE INDEX, on the table: those refresh the counters in place (root `AGENTS.md`), so later runs miss it. The run itself still reports it: `services/investigation.ts` reads committed table facts before the setups.
- Statistical params: `domain/param-matching.ts` reads the SQL and picks the values (pure), `infrastructure/param-mapping.ts` resolves columns and `pg_stats` on a `Tx`.
- A finding's `location` is stamped by the commands (`fileLocation`, `located` in `services/query-input.ts`): the `--file` path as given and `MeasuredQuery.line`, for compare the `--after-file` one on the candidate side. `-e`, stdin and drizzle queries get none.
