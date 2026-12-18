import { describe, expect, test } from "bun:test";
import { parseAnalysis } from "../autopilot.ts";

describe("autopilot analysis file", () => {
	test("a proposal needs an index or a rewrite, no_fix needs only its reason", () => {
		const empty = parseAnalysis(JSON.stringify({ decision: "propose", reason: "faster" }));
		const index = parseAnalysis(
			JSON.stringify({ decision: "propose", reason: "faster", indexes: ["CREATE INDEX ON t (a)"] }),
		);
		const noFix = parseAnalysis(JSON.stringify({ decision: "no_fix", reason: "already indexed" }));

		expect(empty).toEqual({ ok: false, reason: "(root): a proposal needs indexes or an afterQuery" });
		expect(index.ok).toBe(true);
		expect(noFix.ok).toBe(true);
	});
});
