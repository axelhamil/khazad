import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@packages/kit/values";
import { analyzePlan, type PlanSummary } from "../domain/plan-analysis.ts";

const SUMMARY: PlanSummary = {
	executionMs: 40,
	planningMs: 0,
	warmSharedHit: 0,
	warmSharedRead: 0,
	jitMs: undefined,
	serializeMs: undefined,
	triggers: [],
};

function paginated(offset: number, limit: number): JsonObject {
	const fetched = offset + limit;

	return {
		"Node Type": "Limit",
		"Actual Total Time": 40,
		"Actual Loops": 1,
		"Plan Rows": limit,
		"Actual Rows": limit,
		"Shared Hit Blocks": 1200,
		Plans: [
			{
				"Node Type": "Index Scan",
				"Parent Relationship": "Outer",
				"Relation Name": "orders",
				"Index Name": "orders_created_at_idx",
				"Actual Total Time": 38,
				"Actual Loops": 1,
				"Plan Rows": fetched,
				"Actual Rows": fetched,
				"Shared Hit Blocks": 1200,
			},
		],
	};
}

describe("deep_offset", () => {
	test("deep offset: LIMIT 20 OFFSET 150000 raises deep_offset with skipped rows in numbers", () => {
		const found = analyzePlan(paginated(150_000, 20), SUMMARY).filter((finding) => finding.rule === "deep_offset");

		expect(found).toHaveLength(1);
		expect(found[0]?.node).toBe("Limit");
		expect(found[0]?.numbers).toMatchObject({ skipped_rows: 150_000, returned_rows: 20 });
		expect(found[0]?.hint).toContain("keyset");
	});

	test("an InitPlan feeding the Limit is not counted as skipped rows: no OFFSET, no deep_offset", () => {
		const root = paginated(0, 20);
		const initPlan: JsonObject = {
			"Node Type": "Seq Scan",
			"Parent Relationship": "InitPlan",
			"Subplan Name": "InitPlan 1",
			"Relation Name": "users",
			"Actual Total Time": 30,
			"Actual Loops": 1,
			"Plan Rows": 10_000,
			"Actual Rows": 10_000,
			"Shared Hit Blocks": 500,
		};
		const plans = Array.isArray(root.Plans) ? root.Plans : [];
		const rules = analyzePlan({ ...root, Plans: [initPlan, ...plans] }, SUMMARY).map((finding) => finding.rule);

		expect(rules).not.toContain("deep_offset");
	});

	test("OFFSET 100 does not raise deep_offset", () => {
		const rules = analyzePlan(paginated(100, 20), SUMMARY).map((finding) => finding.rule);

		expect(rules).not.toContain("deep_offset");
	});
});
