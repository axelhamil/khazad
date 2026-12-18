/**
 * Every finding rule id khazad can emit, in lowercase snake_case as printed. Plain data with no
 * import, so a module's pure `domain/` can type its findings with it.
 * Contract: an id is never renamed or removed within a `schemaVersion`; a new rule appends an id.
 */
export const RULE_IDS = [
	"seq_scan_selective_filter",
	"index_filter_removes_most_rows",
	"estimate_off",
	"nested_loop_many_inner_loops",
	"sort_spills_to_disk",
	"hash_multiple_batches",
	"bitmap_lossy_blocks",
	"index_only_scan_heap_fetches",
	"memoize_low_hit_ratio",
	"cte_materialized",
	"jit_on_short_query",
	"planning_exceeds_execution",
	"trigger_time",
	"shared_read_on_warm_runs",
	"serialize_heavy",
	"stale_stats",
	"small_data",
	"generic_plan_worse",
	"n_plus_one",
	"deep_offset",
	"unused_index",
	"duplicate_index",
	"redundant_index",
	"invalid_index",
	"fk_without_index",
	"bloat",
	"join_filter_removes_most_rows",
	"hash_aggregate_spills",
] as const;

/** One finding rule id from `RULE_IDS`. */
export type RuleId = (typeof RULE_IDS)[number];
