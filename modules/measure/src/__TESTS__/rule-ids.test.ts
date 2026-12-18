import { describe, expect, test } from "bun:test";
import { isSecurityRule, RULE_IDS, type RuleId } from "@packages/contract/rule-ids";
import type { JsonObject } from "@packages/kit/values";
import { analyzePlan, type PlanSummary, tableFindings } from "../domain/plan-analysis.ts";

const QUIET: PlanSummary = {
	executionMs: 10,
	planningMs: 0,
	warmSharedHit: 0,
	warmSharedRead: 0,
	jitMs: undefined,
	serializeMs: undefined,
	triggers: [],
};

const DOSSIER_ONLY: RuleId[] = [
	"generic_plan_worse",
	"n_plus_one",
	"n_plus_one_scaling",
	"unused_index",
	"duplicate_index",
	"redundant_index",
	"invalid_index",
	"fk_without_index",
	"bloat",
];

const MIGRATION_LINT: RuleId[] = [
	"index_not_concurrent",
	"add_column_rewrite",
	"column_type_rewrite",
	"set_not_null_scan",
	"constraint_not_valid_missing",
	"unique_constraint_lock",
];

function node(fields: JsonObject): JsonObject {
	return { "Actual Total Time": 10, "Actual Loops": 1, "Plan Rows": 1, "Actual Rows": 1, ...fields };
}

const NODE_FIXTURES: [RuleId, JsonObject][] = [
	[
		"seq_scan_selective_filter",
		node({ "Node Type": "Seq Scan", "Shared Hit Blocks": 2000, "Rows Removed by Filter": 99_000 }),
	],
	["index_filter_removes_most_rows", node({ "Node Type": "Index Scan", "Rows Removed by Filter": 5000 })],
	["estimate_off", node({ "Node Type": "Hash Join", "Plan Rows": 1, "Actual Rows": 1000 })],
	[
		"nested_loop_many_inner_loops",
		node({
			"Node Type": "Nested Loop",
			Plans: [
				node({ "Node Type": "Seq Scan", "Parent Relationship": "Outer" }),
				node({ "Node Type": "Index Scan", "Parent Relationship": "Inner", "Actual Loops": 2000 }),
			],
		}),
	],
	["sort_spills_to_disk", node({ "Node Type": "Sort", "Sort Method": "external merge", "Sort Space Type": "Disk" })],
	["hash_multiple_batches", node({ "Node Type": "Hash", "Hash Batches": 4 })],
	["bitmap_lossy_blocks", node({ "Node Type": "Bitmap Heap Scan", "Lossy Heap Blocks": 10 })],
	["index_only_scan_heap_fetches", node({ "Node Type": "Index Only Scan", "Actual Rows": 100, "Heap Fetches": 50 })],
	["memoize_low_hit_ratio", node({ "Node Type": "Memoize", "Cache Hits": 10, "Cache Misses": 200 })],
	["cte_materialized", node({ "Node Type": "CTE Scan" })],
	[
		"deep_offset",
		node({
			"Node Type": "Limit",
			Plans: [node({ "Node Type": "Seq Scan", "Parent Relationship": "Outer", "Actual Rows": 5000 })],
		}),
	],
];

NODE_FIXTURES.push(
	["join_filter_removes_most_rows", node({ "Node Type": "Nested Loop", "Rows Removed by Join Filter": 5000 })],
	["hash_aggregate_spills", node({ "Node Type": "Aggregate", Strategy: "Hashed", "Disk Usage": 5000 })],
);

const SUMMARY_FIXTURES: [RuleId, Partial<PlanSummary>][] = [
	["jit_on_short_query", { jitMs: 5 }],
	["planning_exceeds_execution", { planningMs: 20 }],
	["trigger_time", { triggers: [{ name: "fk", relation: "orders", ms: 5, calls: 1 }] }],
	["shared_read_on_warm_runs", { warmSharedRead: 200 }],
	["serialize_heavy", { serializeMs: 5 }],
];

const QUIET_ROOT = node({ "Node Type": "Result" });

function emittedRules(): RuleId[] {
	const fromNodes = NODE_FIXTURES.map(([rule, root]) => {
		const rules = analyzePlan(root, QUIET).map((finding) => finding.rule);

		expect(rules).toContain(rule);

		return rules;
	});
	const fromSummaries = SUMMARY_FIXTURES.map(([rule, summary]) => {
		const rules = analyzePlan(QUIET_ROOT, { ...QUIET, ...summary }).map((finding) => finding.rule);

		expect(rules).toContain(rule);

		return rules;
	});
	const fromTables = tableFindings([
		{
			name: "public.orders",
			schema: "public",
			table: "orders",
			rows: 10,
			pages: 1,
			currentPages: 1,
			liveRows: 10,
			vacuumedSinceAnalyze: false,
			hasStats: false,
			modifiedSinceAnalyze: 0,
		},
	]).map((finding) => finding.rule);

	expect(fromTables).toEqual(["stale_stats", "small_data"]);

	return [...fromNodes.flat(), ...fromSummaries.flat(), ...fromTables];
}

describe("rule ids", () => {
	test("every plan rule id of RULE_IDS is emitted by plan analysis, one fixture plan per rule", () => {
		const emitted = new Set(emittedRules());
		const planRules = RULE_IDS.filter((rule) => !isSecurityRule(rule));

		expect([...emitted, ...DOSSIER_ONLY, ...MIGRATION_LINT].sort()).toEqual([...planRules].sort());
	});

	test("triggers never take more than the whole execution, though the two medians come from different runs", () => {
		const triggers = [{ name: "fk", relation: "orders", ms: 10.002, calls: 1 }];
		const [finding] = analyzePlan(QUIET_ROOT, { ...QUIET, executionMs: 10, triggers });

		expect(finding?.hint).toContain("triggers take 100 %");
	});
});
