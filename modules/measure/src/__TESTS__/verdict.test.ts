import { describe, expect, test } from "bun:test";
import type { Measurement, RunMetrics } from "../domain/measurement.ts";
import { decide } from "../domain/verdict.ts";

describe("compare verdict", () => {
	const run = (executionMs: number, sharedHit: number): RunMetrics => ({
		executionMs,
		planningMs: 0.1,
		sharedHit,
		sharedRead: 0,
		sharedDirtied: 0,
		sharedWritten: 0,
		tempRead: 0,
		tempWritten: 0,
		jitMs: undefined,
		serializeMs: undefined,
		serializeKb: undefined,
		rows: 10,
	});
	const measurement = (times: number[], buffers: number): Measurement => {
		const runs = times.map((time) => run(time, buffers));
		const sorted = [...times.slice(1)].sort((a, b) => a - b);

		return {
			mode: "custom",
			explainOptions: [],
			cold: run(times[0] ?? 0, buffers),
			median: run(sorted[Math.floor(sorted.length / 2)] ?? 0, buffers),
			runs,
			findings: [],
			unindexedChecks: [],
			plan: {},
			planShape: "",
			textPlan: "",
			hiddenPlanLines: 0,
			rowCount: 10,
			resultHash: undefined,
			genericShape: undefined,
			indexes: [],
			indexesUsed: [],
		};
	};

	test("buffers decide; a time-only gain must beat the run spread, else it is noise", () => {
		const before = measurement([20, 10, 11, 12], 1000);

		expect(decide(before, measurement([20, 10, 11, 12], 800), false).decision).toBe("keep");
		expect(decide(before, measurement([20, 5, 6, 6.5], 1000), false).decision).toBe("keep (time only)");
		expect(decide(before, measurement([20, 6, 7, 9], 1000), false).decision).toBe("reject (noise)");
		expect(decide(before, measurement([20, 5, 5, 5], 1200), false).decision).toBe("reject");
	});

	test("an index able to answer alone, on a table whose visibility map is not set, says to VACUUM first", () => {
		const before = measurement([20, 10, 11, 12], 1000);
		const withIndex = (visibleShare: number): Measurement => ({
			...measurement([20, 1, 1, 1], 1002),
			indexes: [
				{
					name: "users_score_idx",
					ddl: "CREATE INDEX ON users (score)",
					sizeBytes: 8192,
					used: true,
					table: "users",
					visibleShare,
					indexOnly: true,
				},
			],
		});

		const unset = decide(before, withIndex(0), true);

		expect(unset).toMatchObject({ decision: "reject", rule: "visibility map set", vacuumFirst: "users" });
		expect(unset.reason).toContain("VACUUM (ANALYZE) users");
		expect(decide(before, withIndex(1), true)).toMatchObject({ rule: "shared hit + read do not grow" });
		expect(decide(before, withIndex(1), true).vacuumFirst).toBeUndefined();
	});
});
