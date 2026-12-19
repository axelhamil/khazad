# Finding thresholds

The numbers behind a finding, then the numbers behind a [verdict](#verdict-thresholds). Every number a plan rule fires on, from `FINDING_THRESHOLDS` in `modules/measure/src/domain/plan-analysis.ts` (also printed by `khazad investigate --help`). A test keeps this table in sync with the code. Each rule fiche in `docs/rules/` gives the rationale of its own threshold.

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

## Verdict thresholds

What `compare`, `advise-index` and `verify` (`no_regression`) decide on, from `VERDICT_THRESHOLDS` in `modules/measure/src/domain/regression.ts` (also printed by `khazad compare --help`). The same test keeps this table in sync.

| Name | Value | Meaning |
| --- | --- | --- |
| `MIN_CHANGE` | 0.1 | shared hit + read: a drop is a gain, a growth a regression, from this share |
| `MIN_BLOCKS` | 4 | and from this many blocks: under it, the depth of an index or one heap page |
| `SPILL_GROWTH` | 0.1 | temp read + written: a regression above this growth, or from 0 to any |
| `TIME_MARGIN` | 0.3 | time: every warm run of one side beats every one of the other by this share |
| `TIME_MIN_MS` | 1 | and by this many ms |
| `TIME_MIN_WARM_RUNS` | 4 | warm runs a side needs before time decides (`--runs 5`) |

Where each one comes from:

- **Spill**: the rule and the 10 % of [RegreSQL](https://github.com/boringSQL/regresql) (`IsSpillRegression`): temp blocks that appear or grow. It rejects even a large gain in buffers, since a spill grows with the data and with concurrent sessions. `work_mem` raised for that statement (`--after-setup`) is measured like any other fix.
- **Time**: no overlap at all between the two sets of runs, the strictest outcome of a [rank test](https://en.wikipedia.org/wiki/Mann%E2%80%93Whitney_U_test) (with 4 runs a side, 2 orders out of 70 by chance), then a second round, baseline then candidate again, that must agree. Repeating both sides in turn is how [benchmarks on shared machines](https://doi.org/10.1145/3030207.3030229) keep a load spike from looking like a change. The second round runs only when time would change the verdict, or for a bulk write (below). The same statement, settings and plan are the same work: no time decides between them.
- **Bulk writes**: each run leaves dead rows the next one reads, so a write whose runs differ by `MIN_BLOCKS` or more is not judged on one order. A gain of the first round stands, since the dead rows only cost the candidate. Anything else needs a second round: its baseline is compared with both rounds of the candidate, which must agree. A run whose plan is not the one of the untouched table decides nothing. Checked on 392 pairs over PostgreSQL 13 and 18, each side also measured alone on a fresh table: no false gain, no missed loss, 37 % answered "not conclusive", most of them self joins whose plan changed.
- **Ours**: `MIN_BLOCKS`, `TIME_MARGIN` and `TIME_MIN_MS`. No published value was found. The planted defects hold them, each with a control just under: 6 more blocks rejected and 3 accepted, 1.6 times the time rejected and 1.16 accepted, 0.6 times the time kept and 0.84 left as noise.
