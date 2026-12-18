import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@packages/kit/values";
import { analyzePlan, type PlanSummary } from "../domain/plan-analysis.ts";

const SUMMARY: PlanSummary = {
	executionMs: 5,
	planningMs: 0,
	warmSharedHit: 0,
	warmSharedRead: 0,
	jitMs: undefined,
	serializeMs: undefined,
	triggers: [],
};

function scan(planRows: number, actualRows: number): JsonObject {
	return {
		"Node Type": "Seq Scan",
		"Parent Relationship": "Outer",
		"Relation Name": "team_members",
		"Actual Total Time": 2,
		"Actual Loops": 1,
		"Plan Rows": planRows,
		"Actual Rows": actualRows,
		"Shared Hit Blocks": 33,
	};
}

function lookup(): JsonObject {
	return {
		"Node Type": "Hash",
		"Parent Relationship": "Inner",
		"Actual Total Time": 0.1,
		"Actual Loops": 1,
		"Plan Rows": 1,
		"Actual Rows": 1,
		"Shared Hit Blocks": 4,
		Plans: [
			{
				"Node Type": "Index Scan",
				"Parent Relationship": "Outer",
				"Relation Name": "users",
				"Index Name": "users_email_unique",
				"Actual Total Time": 0.1,
				"Actual Loops": 1,
				"Plan Rows": 1,
				"Actual Rows": 1,
				"Shared Hit Blocks": 4,
			},
		],
	};
}

function limited(limitRows: number, outer: JsonObject): JsonObject {
	return {
		"Node Type": "Limit",
		"Actual Total Time": 2,
		"Actual Loops": 1,
		"Plan Rows": 1,
		"Actual Rows": limitRows,
		"Shared Hit Blocks": 37,
		Plans: [
			{
				"Node Type": "Hash Join",
				"Parent Relationship": "Outer",
				"Actual Total Time": 2,
				"Actual Loops": 1,
				"Plan Rows": 1,
				"Actual Rows": limitRows,
				"Shared Hit Blocks": 37,
				Plans: [outer, lookup()],
			},
		],
	};
}

function estimateNodes(root: JsonObject): string[] {
	return analyzePlan(root, SUMMARY)
		.filter((finding) => finding.rule === "estimate_off")
		.map((finding) => finding.node);
}

describe("estimate_off", () => {
	test("a scan a Limit stopped early through a streaming join is not a misestimate", () => {
		expect(estimateNodes(limited(1, scan(220_000, 4_242)))).toEqual([]);
	});

	test("an underestimate under a Limit is still reported", () => {
		expect(estimateNodes(limited(1, scan(2, 4_242)))).toEqual(["Seq Scan on team_members"]);
	});

	test("a scan read to its end, the Limit returning fewer rows than planned, is still reported", () => {
		expect(estimateNodes(limited(0, scan(220_000, 4_242)))).toEqual(["Seq Scan on team_members"]);
	});

	test("a scan under a blocking Sort runs to its end whatever the Limit: still reported", () => {
		const sorted: JsonObject = {
			"Node Type": "Sort",
			"Parent Relationship": "Outer",
			"Actual Total Time": 2,
			"Actual Loops": 1,
			"Plan Rows": 220_000,
			"Actual Rows": 1,
			"Shared Hit Blocks": 33,
			Plans: [scan(220_000, 4_242)],
		};

		expect(estimateNodes(limited(1, sorted))).toEqual(["Seq Scan on team_members"]);
	});

	test("the same overestimate with no Limit is reported", () => {
		expect(estimateNodes(scan(220_000, 4_242))).toEqual(["Seq Scan on team_members"]);
	});
});
