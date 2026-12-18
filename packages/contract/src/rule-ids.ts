/** The security rule ids of `audit --security`, read from the catalog. */
export const CATALOG_SECURITY_RULE_IDS = [
	"app_role_superuser",
	"app_role_bypass_rls",
	"app_role_create_privileges",
	"app_role_owns_rls_table",
	"schema_create_to_public",
	"public_table_grant",
	"public_default_privileges",
	"security_definer_search_path",
	"function_in_writable_schema",
	"external_access_extension",
	"sensitive_column_plain_text",
	"tenant_table_without_rls",
	"rls_enabled_without_policy",
	"rls_policy_tenant_drift",
] as const;

/**
 * The Drizzle footgun rule ids of `security`, scope and input mistakes rather than injections: a filter
 * that can vanish, a write with no where, a request body written as is, unescaped LIKE input, an uncapped
 * limit. Plain data, part of `CODE_SECURITY_RULE_IDS`.
 */
export const DRIZZLE_FOOTGUN_RULE_IDS = [
	"where_may_be_undefined",
	"write_without_where",
	"mass_assignment",
	"like_unescaped_input",
	"limit_from_input",
] as const;

/** The security rule ids of `security`, read from the code and the installed drizzle-orm. */
export const CODE_SECURITY_RULE_IDS = [
	"sql_raw_dynamic",
	"sql_identifier_dynamic",
	"execute_dynamic_string",
	"sql_string_concatenation",
	"drizzle_orm_vulnerable_version",
	"tenant_predicate_missing",
	...DRIZZLE_FOOTGUN_RULE_IDS,
] as const;

/**
 * The security rule ids only `migrations lint` emits, read from drizzle-kit SQL migrations. The lint
 * also emits the catalog ids a migration statement plants (a grant to `PUBLIC`, a role attribute).
 */
export const MIGRATION_SECURITY_RULE_IDS = ["rls_disabled", "policy_dropped"] as const;

/**
 * Every security rule id: plain data, a subset of `RULE_IDS` appended after the plan rules. Their
 * fiches use `SECURITY_FICHE_HEADINGS`.
 */
export const SECURITY_RULE_IDS = [
	...CATALOG_SECURITY_RULE_IDS,
	...CODE_SECURITY_RULE_IDS,
	...MIGRATION_SECURITY_RULE_IDS,
] as const;

/**
 * Extensions that let the database reach the network, the server's files or a foreign server:
 * flagged as `external_access_extension` by `audit --security` when installed and by `migrations
 * lint` when a migration creates one. Plain data shared by both.
 */
export const EXTERNAL_ACCESS_EXTENSIONS: readonly string[] = ["dblink", "postgres_fdw", "file_fdw"];

/** One catalog security rule id from `CATALOG_SECURITY_RULE_IDS`. */
export type CatalogSecurityRuleId = (typeof CATALOG_SECURITY_RULE_IDS)[number];

/** One security rule id from `SECURITY_RULE_IDS`. */
export type SecurityRuleId = (typeof SECURITY_RULE_IDS)[number];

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
	...SECURITY_RULE_IDS,
	"index_not_concurrent",
	"add_column_rewrite",
	"column_type_rewrite",
	"set_not_null_scan",
	"constraint_not_valid_missing",
	"unique_constraint_lock",
	"n_plus_one_scaling",
] as const;

/** One finding rule id from `RULE_IDS`. */
export type RuleId = (typeof RULE_IDS)[number];

/** Whether a rule id is one of `SECURITY_RULE_IDS`. */
export function isSecurityRule(id: string): id is SecurityRuleId {
	return SECURITY_RULE_IDS.some((rule) => rule === id);
}
