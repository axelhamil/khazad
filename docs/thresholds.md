# Finding thresholds

Every number a plan rule fires on, from `FINDING_THRESHOLDS` in `modules/measure/src/domain/plan-analysis.ts` (also printed by `khazad investigate --help`). A test keeps this table in sync with the code. Each rule fiche in `docs/rules/` gives the rationale of its own threshold.

## Node gate

A plan node is analyzed only when it carries at least `NODE_MIN_SHARE` (1 %) of the plan's shared buffers (hit + read, inclusive of its children) or of its rows (actual rows x loops, summed over the nodes). Both are the same on every run for the same data, unlike a share of execution time, which flips near the threshold. A plan with no buffers at all passes every node. Rules on the whole query (JIT, planning, triggers, cache, serialization) read timings and are left out of any comparison of two runs (`NOISY_RULES` in `bench/defects.ts`).

## Thresholds

Not configurable: a threshold that moves between machines would make a baseline or a dossier unreproducible, and each one is argued in its fiche.

| Name | Value | Meaning |
| --- | --- | --- |
| `NODE_MIN_SHARE` | 0.01 | nodes under this share of the plan buffers and of the plan rows are ignored |
| `SEQ_SCAN_MIN_PAGES` | 1000 | seq_scan_selective_filter: pages read at least |
| `SEQ_SCAN_MIN_FILTERED_SHARE` | 0.9 | seq_scan_selective_filter: share of rows removed |
| `INDEX_FILTER_FACTOR` | 10 | index_filter_removes_most_rows: removed > returned x |
| `INDEX_FILTER_MIN_REMOVED` | 1000 | index_filter_removes_most_rows: rows removed at least |
| `ESTIMATE_ERROR_FACTOR` | 10 | estimate_off: estimated/actual rows off by x |
| `ESTIMATE_MIN_ROW_GAP` | 100 | estimate_off: absolute row gap at least |
| `NESTED_LOOP_MAX_INNER_LOOPS` | 1000 | nested_loop_many_inner_loops: loops above |
| `HEAP_FETCH_MAX_SHARE` | 0.1 | index_only_scan_heap_fetches: heap fetches / rows above |
| `MEMOIZE_MIN_HIT_RATIO` | 0.5 | memoize_low_hit_ratio: hit ratio under |
| `MEMOIZE_MIN_LOOKUPS` | 100 | memoize_low_hit_ratio: lookups at least |
| `JIT_SHORT_QUERY_MS` | 1000 | jit_on_short_query: execution under (ms) |
| `PLANNING_MIN_MS` | 1 | planning_exceeds_execution: planning at least (ms) |
| `TRIGGER_MAX_SHARE` | 0.1 | trigger_time: trigger share of execution above |
| `TRIGGER_MIN_MS` | 1 | trigger_time: trigger time at least (ms) |
| `FK_CHECK_MIN_PAGES` | 100 | fk_without_index on a measured write: pages its foreign key checks scan at least |
| `SHARED_READ_MIN_BLOCKS` | 100 | shared_read_on_warm_runs: warm reads at least |
| `SERIALIZE_MAX_SHARE` | 0.3 | serialize_heavy: serialization share above |
| `STALE_MOD_SHARE` | 0.1 | stale_stats: rows modified since ANALYZE / rows above, and pages grew, live rows fell by this share or VACUUM ran since |
| `SMALL_MAX_ROWS` | 10000 | small_data: rows under |
| `SMALL_MAX_PAGES` | 500 | small_data: pages under |
| `GENERIC_WORSE_FACTOR` | 1.5 | generic_plan_worse: generic buffers / custom buffers above |
| `DEEP_OFFSET_MIN_SKIPPED` | 1000 | deep_offset: rows a Limit reads then skips at least |
| `JOIN_FILTER_FACTOR` | 10 | join_filter_removes_most_rows: removed > returned x |
| `JOIN_FILTER_MIN_REMOVED` | 1000 | join_filter_removes_most_rows: rows removed at least |
| `HASH_AGG_MIN_DISK_KB` | 1000 | hash_aggregate_spills: kB written to disk at least |

