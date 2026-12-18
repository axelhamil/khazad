import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { JsonObject } from "@packages/kit/values";
import { analyzePlan, FINDING_THRESHOLDS, type PlanSummary } from "../domain/plan-analysis.ts";
import { VERDICT_THRESHOLDS } from "../domain/regression.ts";

const SUMMARY: PlanSummary = {
	executionMs: 100,
	planningMs: 0,
	warmSharedHit: 0,
	warmSharedRead: 0,
	jitMs: undefined,
	serializeMs: undefined,
	triggers: [],
};

function node(fields: JsonObject): JsonObject {
	return { "Actual Total Time": 1, "Actual Loops": 1, "Plan Rows": 1, "Actual Rows": 1, ...fields };
}

function joinOver(timeMs: number, innerBuffers: number): JsonObject {
	return node({
		"Node Type": "Hash Join",
		"Shared Hit Blocks": 10_000 + innerBuffers,
		Plans: [
			node({
				"Node Type": "Seq Scan",
				"Parent Relationship": "Outer",
				"Actual Rows": 1_000_000,
				"Shared Hit Blocks": 10_000,
			}),
			node({
				"Node Type": "Index Scan",
				"Parent Relationship": "Inner",
				"Actual Total Time": timeMs,
				"Shared Hit Blocks": innerBuffers,
				"Rows Removed by Filter": 5000,
			}),
		],
	});
}

const rulesOf = (root: JsonObject) => analyzePlan(root, SUMMARY).map((finding) => finding.rule);

describe("node gate", () => {
	test("a node under 1 % of the plan buffers is ignored whatever its time", () => {
		expect(rulesOf(joinOver(90, 50))).not.toContain("index_filter_removes_most_rows");
	});

	test("a node at 1 % of the plan buffers is kept whatever its time", () => {
		expect(rulesOf(joinOver(0.001, 110))).toContain("index_filter_removes_most_rows");
	});

	test("the same plan gives the same findings whatever the timings", () => {
		const fast = analyzePlan(joinOver(0.01, 500), { ...SUMMARY, executionMs: 1 });
		const slow = analyzePlan(joinOver(80, 500), { ...SUMMARY, executionMs: 400 });

		expect(fast.map((finding) => finding.rule)).toEqual(slow.map((finding) => finding.rule));
	});

	test("a node with no buffers is kept when it carries 1 % of the rows", () => {
		const cteScan = node({ "Node Type": "CTE Scan", "Actual Rows": 500 });
		const root = node({ "Node Type": "Hash Join", "Shared Hit Blocks": 5000, Plans: [cteScan] });

		expect(rulesOf(root)).toContain("cte_materialized");
	});
});

describe("join_filter_removes_most_rows", () => {
	const joinFilter = (removed: number, returned: number) =>
		node({
			"Node Type": "Nested Loop",
			"Actual Rows": returned,
			"Rows Removed by Join Filter": removed,
			"Join Filter": "(a.x < b.y)",
		});

	test("raises when the join discards more than 10 times what it returns, at least 1000 rows", () => {
		const found = analyzePlan(joinFilter(50_000, 100), SUMMARY).filter(
			(finding) => finding.rule === "join_filter_removes_most_rows",
		);

		expect(found).toHaveLength(1);
		expect(found[0]?.numbers).toMatchObject({ removed: 50_000, returned: 100 });
	});

	test("multiplies the per loop counts by the loops", () => {
		const looped = { ...joinFilter(600, 10), "Actual Loops": 3 };

		expect(rulesOf(looped)).toContain("join_filter_removes_most_rows");
	});

	test("stays quiet under 1000 removed rows or when the join keeps a fair share", () => {
		expect(rulesOf(joinFilter(900, 1))).not.toContain("join_filter_removes_most_rows");
		expect(rulesOf(joinFilter(50_000, 20_000))).not.toContain("join_filter_removes_most_rows");
	});
});

describe("hash_aggregate_spills", () => {
	const aggregate = (fields: JsonObject) => node({ "Node Type": "Aggregate", Strategy: "Hashed", ...fields });

	test("raises when a hashed aggregate wrote to disk, with its disk usage and partitions", () => {
		const found = analyzePlan(aggregate({ "Disk Usage": 40_000, "HashAgg Batches": 33 }), SUMMARY).filter(
			(finding) => finding.rule === "hash_aggregate_spills",
		);

		expect(found).toHaveLength(1);
		expect(found[0]?.numbers).toMatchObject({ disk_kb: 40_000, batches: 33 });
	});

	test("stays quiet with no disk usage, a plain aggregate or a small spill", () => {
		expect(rulesOf(aggregate({ "Disk Usage": 0, "HashAgg Batches": 1 }))).not.toContain("hash_aggregate_spills");
		expect(rulesOf(node({ "Node Type": "Aggregate", Strategy: "Plain", "Disk Usage": 40_000 }))).not.toContain(
			"hash_aggregate_spills",
		);
		expect(rulesOf(aggregate({ "Disk Usage": 100, "HashAgg Batches": 2 }))).not.toContain("hash_aggregate_spills");
	});
});

describe("thresholds table", () => {
	test("docs/thresholds.md lists every threshold with its value", () => {
		const doc = readFileSync(join(import.meta.dir, "..", "..", "..", "..", "docs", "thresholds.md"), "utf8");
		const missing = [...FINDING_THRESHOLDS, ...VERDICT_THRESHOLDS]
			.filter(([name, value]) => !doc.includes(`| \`${name}\` | ${value} |`))
			.map(([name]) => name);

		expect(missing).toEqual([]);
	});
});
