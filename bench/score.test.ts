import { describe, expect, test } from "bun:test";
import type { Defect } from "./defects.ts";
import { type DefectResult, score } from "./score.ts";

const DEFECTS: Defect[] = [
	{ id: "planted", command: "explain", args: [], expect: { rules: ["seq_scan_selective_filter"] } },
	{ id: "audit", command: "audit", args: [], expect: { auditSection: "redundant" } },
	{ id: "control", command: "explain", args: [], expect: { absentRules: ["deep_offset", "n_plus_one"] } },
	{ id: "should-keep", command: "compare", args: [], expect: { verdict: "keep" } },
	{ id: "should-reject", command: "compare", args: [], expect: { verdict: "reject" } },
	{ id: "advisor-win", command: "advise-index", args: [], expect: { winnerColumns: ["user_id"] } },
	{ id: "advisor-none", command: "advise-index", args: [], expect: { noWinner: true } },
	{
		id: "security",
		command: "audit",
		args: ["--security"],
		expect: {
			flagged: [{ rule: "security_definer_search_path", object: "sec.definer_open()" }],
			notFlagged: [{ rule: "security_definer_search_path", object: "sec.definer_pinned()" }],
		},
	},
];

function result(id: string, overrides: Partial<DefectResult> = {}): DefectResult {
	return { id, found: [], exitCode: 0, pass: true, reasons: [], ...overrides };
}

describe("score", () => {
	test("score counts a planted defect with the expected rule as detected", () => {
		const results = [
			result("planted", { found: ["seq_scan_selective_filter"] }),
			result("audit", { pass: false, reasons: ["audit section redundant is empty"] }),
			result("control"),
		];

		expect(score(results, DEFECTS)).toEqual({ detected: 1, total: 4, falseAlarms: 0, falseKeeps: 0 });
	});

	test("a finding on a notFlagged control is a false alarm, a flagged object a detection", () => {
		const objects = [
			"security_definer_search_path on sec.definer_open()",
			"security_definer_search_path on sec.definer_pinned()",
		];
		const results = [result("security", { objects, pass: false })];

		expect(score(results, DEFECTS)).toEqual({ detected: 0, total: 4, falseAlarms: 1, falseKeeps: 0 });
		expect(score([result("security", { objects: objects.slice(0, 1) })], DEFECTS).detected).toBe(1);
	});

	test("score counts a rule present in absentRules as a false alarm", () => {
		const results = [result("control", { found: ["deep_offset", "n_plus_one", "estimate_off"], pass: false })];

		expect(score(results, DEFECTS).falseAlarms).toBe(2);
	});

	test("a keep where reject was expected is a false keep; a reject where keep was expected is not", () => {
		const results = [
			result("should-reject", { verdict: "keep (time only)", pass: false }),
			result("should-keep", { verdict: "reject", pass: false }),
		];

		expect(score(results, DEFECTS).falseKeeps).toBe(1);
	});

	test("an advisor winner where none should win is a false keep, an expected winner a detection", () => {
		const winner = { columns: ["user_id"], decision: "keep" };
		const results = [result("advisor-none", { winner, pass: false }), result("advisor-win", { winner })];

		expect(score(results, DEFECTS)).toEqual({ detected: 1, total: 4, falseAlarms: 0, falseKeeps: 1 });
	});
});
