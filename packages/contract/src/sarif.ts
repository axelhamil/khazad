import { compareText } from "@packages/kit/values";
import type { z } from "zod";
import type { FindingSchema } from "./outputs.ts";
import { RULE_IDS, type RuleId } from "./rule-ids.ts";

/** The part of a finding SARIF reads: its rule, its hint as the message, and its source line when known. */
export type ContractFinding = Pick<z.infer<typeof FindingSchema>, "rule" | "hint" | "location">;

/** SARIF result level, the severity a code scanning UI shows. */
export type SarifLevel = "error" | "warning" | "note";

/**
 * SARIF level of each rule id: `warning` by default, `error` for the rules whose cost grows with the
 * data (a selective filter read by a seq scan, a sort spilling to disk, an N+1 loop). Listed in full, so a
 * new rule id fails `type-check` until it gets a level.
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
};

interface SarifRule {
	id: RuleId;
	defaultConfiguration: { level: SarifLevel };
}

interface SarifResult {
	ruleId: RuleId;
	ruleIndex: number;
	level: SarifLevel;
	message: { text: string };
	locations: [{ physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }];
}

/** A SARIF 2.1.0 log with one run: the shape `toSarif` writes, a subset of the OASIS schema. */
export interface SarifLog {
	$schema: string;
	version: "2.1.0";
	runs: [{ tool: { driver: { name: string; version: string; rules: SarifRule[] } }; results: SarifResult[] }];
}

const SARIF_SCHEMA_URI = "https://json.schemastore.org/sarif-2.1.0.json";

/**
 * Builds the SARIF 2.1.0 log of a run's findings, for code scanning. Pure.
 * Contract: only findings with a `location` (file and line) become results, never a made up URI, so a
 * run without one is a valid log with zero results; the driver lists every rule id of `RULE_IDS`;
 * results are sorted by uri, line, then rule id.
 */
export function toSarif(findings: readonly ContractFinding[], tool: { name: "khazad"; version: string }): SarifLog {
	const results = findings.flatMap(toResult).sort(compareResults);

	return {
		$schema: SARIF_SCHEMA_URI,
		version: "2.1.0",
		runs: [
			{
				tool: {
					driver: {
						name: tool.name,
						version: tool.version,
						rules: RULE_IDS.map((id) => ({ id, defaultConfiguration: { level: SARIF_LEVEL[id] } })),
					},
				},
				results,
			},
		],
	};
}

function toResult(finding: ContractFinding): SarifResult[] {
	if (!finding.location) return [];

	return [
		{
			ruleId: finding.rule,
			ruleIndex: RULE_IDS.indexOf(finding.rule),
			level: SARIF_LEVEL[finding.rule],
			message: { text: finding.hint },
			locations: [
				{
					physicalLocation: {
						artifactLocation: { uri: encodeURI(finding.location.file.replaceAll("\\", "/")) },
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
