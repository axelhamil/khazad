import { describe, expect, test } from "bun:test";
import { EXIT } from "@packages/contract/exit-codes";
import { type ObservedFinding, type RealAppLabels, scoreRealApp, summarizeRealApp } from "./real-app-score.ts";

const LABELS: RealAppLabels = {
	defects: [
		{ id: "fk", run: "audit", rules: ["fk_without_index"], object: "a_user_id_fk", why: "unindexed fk" },
		{
			id: "scan",
			run: "get-a",
			rules: ["seq_scan_selective_filter"],
			object: "Seq Scan on a",
			why: "whole table for one row",
		},
		{
			id: "small-scan",
			run: "get-b",
			rules: ["seq_scan_selective_filter"],
			object: "Seq Scan on b",
			why: "whole table for one row",
			knownMiss: "under the page threshold",
		},
	],
	falseAlarms: [{ run: "get-c", rule: "estimate_off", object: "Seq Scan on c", why: "a Limit stops the scan" }],
};

const FK: ObservedFinding = { run: "audit", rule: "fk_without_index", object: "a_user_id_fk" };
const SCAN: ObservedFinding = { run: "get-a", rule: "seq_scan_selective_filter", object: "Seq Scan on a" };
const ESTIMATE: ObservedFinding = { run: "get-c", rule: "estimate_off", object: "Seq Scan on c" };
const DETECTED = [FK, SCAN, ESTIMATE];

describe("scoreRealApp", () => {
	test("a labeled defect is detected when its run reports one of its rules on its object", () => {
		const score = scoreRealApp(LABELS, DETECTED);

		expect(score.detected).toBe(2);
		expect(score.total).toBe(3);
		expect(score.misses.map((defect) => defect.id)).toEqual(["small-scan"]);
		expect(score.regressions).toEqual([]);
	});

	test("a known false alarm is counted but does not fail the run", () => {
		const score = scoreRealApp(LABELS, DETECTED);

		expect(score.knownFalseAlarms).toBe(1);
		expect(score.newFindings).toEqual([]);
		expect(score.precision).toBeCloseTo(2 / 3);
		expect(summarizeRealApp(score).exitCode).toBe(EXIT.ok);
	});

	test("a seeded extra finding no label explains fails the run as a new false alarm", () => {
		const extra: ObservedFinding = { run: "get-a", rule: "deep_offset", object: "Limit" };
		const score = scoreRealApp(LABELS, [...DETECTED, extra]);
		const summary = summarizeRealApp(score);

		expect(score.newFindings).toEqual([extra]);
		expect(summary.exitCode).toBe(EXIT.findings);
		expect(summary.lines).toContain("NEW get-a: deep_offset on Limit");
	});

	test("a labeled defect no longer detected, and not a known miss, fails the run", () => {
		const score = scoreRealApp(LABELS, [SCAN, ESTIMATE]);

		expect(score.regressions.map((defect) => defect.id)).toEqual(["fk"]);
		expect(summarizeRealApp(score).exitCode).toBe(EXIT.findings);
	});

	test("the same finding seen twice (custom and generic plan) counts once", () => {
		const score = scoreRealApp(LABELS, [...DETECTED, { ...SCAN }]);

		expect(score.findings).toBe(3);
	});

	test("a known miss now detected and a false alarm no longer seen are reported as stale labels", () => {
		const fixed: ObservedFinding[] = [
			FK,
			SCAN,
			{ run: "get-b", rule: "seq_scan_selective_filter", object: "Seq Scan on b" },
		];
		const score = scoreRealApp(LABELS, fixed);

		expect(score.staleLabels).toEqual([
			"known miss small-scan is detected now",
			"false alarm get-c: estimate_off on Seq Scan on c is not reported any more",
		]);
		expect(summarizeRealApp(score).exitCode).toBe(EXIT.ok);
	});

	test("the score line gives detected, false alarms split known and new, and precision", () => {
		const { lines } = summarizeRealApp(scoreRealApp(LABELS, DETECTED));

		expect(lines.at(-1)).toBe("score: detected 2/3, falseAlarms 1 (known 1, new 0), precision 0.67");
	});
});
