import { isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { compareText } from "@packages/kit/values";
import type { z } from "zod";
import type { FindingSchema } from "./outputs.ts";
import { isSecurityRule, RULE_IDS, type RuleId, type SecurityRuleId } from "./rule-ids.ts";

/** The part of a finding SARIF reads: its rule, its hint as the message, and its source line when known. */
export type ContractFinding = Pick<z.infer<typeof FindingSchema>, "rule" | "hint" | "location">;

/** SARIF result level, the severity a code scanning UI shows. */
export type SarifLevel = "error" | "warning" | "note";

/**
 * SARIF level of each rule id: `warning` by default, `error` for the rules whose cost grows with the
 * data (a selective filter read by a seq scan, a sort spilling to disk, an N+1 loop, a migration that
 * rewrites a table or builds an index while writes wait). Listed in full, so a new rule id fails
 * `type-check` until it gets a level.
 */
export const SARIF_LEVEL: Record<RuleId, SarifLevel> = {
	seq_scan_selective_filter: "error",
	index_filter_removes_most_rows: "warning",
	estimate_off: "warning",
	nested_loop_many_inner_loops: "warning",
	sort_spills_to_disk: "error",
	hash_multiple_batches: "warning",
	bitmap_lossy_blocks: "warning",
	index_only_scan_heap_fetches: "warning",
	memoize_low_hit_ratio: "warning",
	cte_materialized: "warning",
	jit_on_short_query: "warning",
	planning_exceeds_execution: "warning",
	trigger_time: "warning",
	shared_read_on_warm_runs: "warning",
	serialize_heavy: "warning",
	stale_stats: "warning",
	small_data: "warning",
	generic_plan_worse: "warning",
	n_plus_one: "error",
	deep_offset: "warning",
	unused_index: "warning",
	duplicate_index: "warning",
	redundant_index: "warning",
	invalid_index: "warning",
	fk_without_index: "warning",
	bloat: "warning",
	join_filter_removes_most_rows: "warning",
	hash_aggregate_spills: "warning",
	app_role_superuser: "error",
	app_role_bypass_rls: "error",
	app_role_create_privileges: "warning",
	app_role_owns_rls_table: "error",
	schema_create_to_public: "warning",
	public_table_grant: "warning",
	public_default_privileges: "warning",
	security_definer_search_path: "error",
	function_in_writable_schema: "warning",
	external_access_extension: "warning",
	sensitive_column_plain_text: "note",
	tenant_table_without_rls: "warning",
	rls_enabled_without_policy: "warning",
	rls_policy_tenant_drift: "error",
	index_not_concurrent: "error",
	add_column_rewrite: "error",
	column_type_rewrite: "error",
	set_not_null_scan: "warning",
	constraint_not_valid_missing: "warning",
	unique_constraint_lock: "error",
	n_plus_one_scaling: "error",
	sql_raw_dynamic: "error",
	sql_identifier_dynamic: "warning",
	execute_dynamic_string: "error",
	sql_string_concatenation: "error",
	drizzle_orm_vulnerable_version: "error",
	tenant_predicate_missing: "warning",
	where_may_be_undefined: "error",
	write_without_where: "error",
	mass_assignment: "error",
	like_unescaped_input: "warning",
	limit_from_input: "warning",
	rls_disabled: "error",
	policy_dropped: "warning",
};

/** What code scanning ranks a security rule by: its CVSS-like severity (0.0 to 10.0) and its CWE number. */
export interface SecurityRuleMeta {
	severity: number;
	cwe: number;
}

/**
 * Severity and CWE of each security rule id, written to the rule's SARIF `properties` as
 * `security-severity` and the tags `security` and `external/cwe/cwe-<n>`. Listed in full, so a new
 * security rule fails `type-check` until it gets both.
 */
export const SECURITY_RULE_META: Record<SecurityRuleId, SecurityRuleMeta> = {
	app_role_superuser: { severity: 9.0, cwe: 250 },
	app_role_bypass_rls: { severity: 8.0, cwe: 863 },
	app_role_create_privileges: { severity: 6.5, cwe: 269 },
	app_role_owns_rls_table: { severity: 7.5, cwe: 863 },
	schema_create_to_public: { severity: 7.0, cwe: 732 },
	public_table_grant: { severity: 6.5, cwe: 732 },
	public_default_privileges: { severity: 6.5, cwe: 732 },
	security_definer_search_path: { severity: 8.0, cwe: 426 },
	function_in_writable_schema: { severity: 6.0, cwe: 427 },
	external_access_extension: { severity: 5.0, cwe: 829 },
	sensitive_column_plain_text: { severity: 3.0, cwe: 312 },
	tenant_table_without_rls: { severity: 6.5, cwe: 862 },
	rls_enabled_without_policy: { severity: 4.0, cwe: 863 },
	rls_policy_tenant_drift: { severity: 7.5, cwe: 863 },
	sql_raw_dynamic: { severity: 9.0, cwe: 89 },
	sql_identifier_dynamic: { severity: 6.5, cwe: 89 },
	execute_dynamic_string: { severity: 9.0, cwe: 89 },
	sql_string_concatenation: { severity: 8.0, cwe: 89 },
	drizzle_orm_vulnerable_version: { severity: 8.0, cwe: 1395 },
	tenant_predicate_missing: { severity: 7.0, cwe: 863 },
	where_may_be_undefined: { severity: 7.5, cwe: 863 },
	write_without_where: { severity: 8.0, cwe: 863 },
	mass_assignment: { severity: 7.5, cwe: 915 },
	like_unescaped_input: { severity: 5.3, cwe: 155 },
	limit_from_input: { severity: 5.3, cwe: 770 },
	rls_disabled: { severity: 8.0, cwe: 863 },
	policy_dropped: { severity: 6.5, cwe: 863 },
};

/**
 * Lowest `security-severity` of each band, as GitHub code scanning ranks them: `--fail-on high` fails
 * on a finding whose rule scores 7.0 or more.
 */
export const SECURITY_SEVERITY_FLOOR = { critical: 9.0, high: 7.0, medium: 4.0, low: 0.1 } as const;

/** One band of `SECURITY_SEVERITY_FLOOR`. */
export type SecuritySeverity = keyof typeof SECURITY_SEVERITY_FLOOR;

/** Whether `value` names a band of `SECURITY_SEVERITY_FLOOR`. */
export function isSecuritySeverity(value: string): value is SecuritySeverity {
	return Object.hasOwn(SECURITY_SEVERITY_FLOOR, value);
}

/** The band a rule id falls in, undefined for a rule that is not a security rule. */
export function securitySeverityOf(rule: string): SecuritySeverity | undefined {
	if (!isSecurityRule(rule)) return undefined;

	const score = SECURITY_RULE_META[rule].severity;
	const bands: SecuritySeverity[] = ["critical", "high", "medium", "low"];

	return bands.find((band) => score >= SECURITY_SEVERITY_FLOOR[band]);
}

interface SarifRule {
	id: RuleId;
	defaultConfiguration: { level: SarifLevel };
	properties?: { "security-severity": string; tags: string[] };
}

interface SarifResult {
	ruleId: RuleId;
	ruleIndex: number;
	level: SarifLevel;
	message: { text: string };
	locations: [
		{
			physicalLocation: { artifactLocation: { uri: string; uriBaseId: typeof SRCROOT }; region: { startLine: number } };
		},
	];
}

/**
 * Where the finding files sit: `root` is the directory `%SRCROOT%` stands for (the git root, where code
 * scanning resolves uris), `cwd` the directory a relative `location.file` is relative to. Both absolute.
 */
export interface SarifPaths {
	root: string;
	cwd: string;
}

/** A SARIF 2.1.0 log with one run: the shape `toSarif` writes, a subset of the OASIS schema. */
export interface SarifLog {
	$schema: string;
	version: "2.1.0";
	runs: [
		{
			tool: { driver: { name: string; version: string; rules: SarifRule[] } };
			originalUriBaseIds: Record<typeof SRCROOT, { uri: string }>;
			results: SarifResult[];
		},
	];
}

const SARIF_SCHEMA_URI = "https://json.schemastore.org/sarif-2.1.0.json";
const SRCROOT = "%SRCROOT%";

/**
 * Builds the SARIF 2.1.0 log of a run's findings, for code scanning. Pure.
 * Contract: only findings with a `location` (file and line) inside `paths.root` become results, their
 * uri relative to `%SRCROOT%` (never absolute nor `../`, which code scanning drops), never a made up URI,
 * so a run without one is a valid log with zero results; the driver lists every rule id of `RULE_IDS`, a
 * security rule with its `security-severity` and CWE tag; results are sorted by uri, line, then rule id.
 */
export function toSarif(
	findings: readonly ContractFinding[],
	tool: { name: "khazad"; version: string },
	paths: SarifPaths,
): SarifLog {
	const results = findings.flatMap((finding) => toResult(finding, paths)).sort(compareResults);

	return {
		$schema: SARIF_SCHEMA_URI,
		version: "2.1.0",
		runs: [
			{
				tool: {
					driver: {
						name: tool.name,
						version: tool.version,
						rules: RULE_IDS.map(toRule),
					},
				},
				originalUriBaseIds: { [SRCROOT]: { uri: rootUri(paths.root) } },
				results,
			},
		],
	};
}

function toRule(id: RuleId): SarifRule {
	const rule: SarifRule = { id, defaultConfiguration: { level: SARIF_LEVEL[id] } };

	if (!isSecurityRule(id)) return rule;

	const { severity, cwe } = SECURITY_RULE_META[id];

	return {
		...rule,
		properties: { "security-severity": severity.toFixed(1), tags: ["security", `external/cwe/cwe-${cwe}`] },
	};
}

function rootUri(root: string): string {
	const uri = pathToFileURL(root).href;

	return uri.endsWith("/") ? uri : `${uri}/`;
}

function rootRelative(file: string, paths: SarifPaths): string | undefined {
	const path = relative(paths.root, resolve(paths.cwd, file));

	if (path === "" || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) return undefined;

	return encodeURI(path.replaceAll("\\", "/"));
}

function toResult(finding: ContractFinding, paths: SarifPaths): SarifResult[] {
	const uri = finding.location ? rootRelative(finding.location.file, paths) : undefined;

	if (!finding.location || uri === undefined) return [];

	return [
		{
			ruleId: finding.rule,
			ruleIndex: RULE_IDS.indexOf(finding.rule),
			level: SARIF_LEVEL[finding.rule],
			message: { text: finding.hint },
			locations: [
				{
					physicalLocation: {
						artifactLocation: { uri, uriBaseId: SRCROOT },
						region: { startLine: finding.location.line },
					},
				},
			],
		},
	];
}

function compareResults(a: SarifResult, b: SarifResult): number {
	const left = a.locations[0].physicalLocation;
	const right = b.locations[0].physicalLocation;

	return (
		compareText(left.artifactLocation.uri, right.artifactLocation.uri) ||
		left.region.startLine - right.region.startLine ||
		compareText(a.ruleId, b.ruleId)
	);
}
