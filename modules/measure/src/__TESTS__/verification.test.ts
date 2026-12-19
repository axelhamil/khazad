import { describe, expect, test } from "bun:test";
import type { Measurement, RunMetrics } from "../domain/measurement.ts";
import type { MeasuredPair } from "../domain/regression.ts";
import { decide } from "../domain/verdict.ts";
import {
	type ScenarioComparison,
	scenarioChecks,
	verifyVerdict,
	type WriteCost,
	writeCostChecks,
} from "../domain/verification.ts";

function metrics(buffers: number): RunMetrics {
	return {
		executionMs: 1,
		planningMs: 0,
		sharedHit: buffers,
		sharedRead: 0,
		sharedDirtied: 0,
		sharedWritten: 0,
		tempRead: 0,
		tempWritten: 0,
		jitMs: undefined,
		serializeMs: undefined,
		serializeKb: undefined,
		rows: 20,
	};
}

function measured(
	buffers: number,
	options: { shape?: string; hash?: string; mode?: "custom" | "generic"; switches?: boolean } = {},
) {
	const median = metrics(buffers);
	const measurement: Measurement = {
		mode: options.mode ?? "custom",
		explainOptions: [],
		cold: median,
		median,
		runs: [median, median],
		findings: [],
		unindexedChecks: [],
		plan: {},
		planShape: options.shape ?? "0:Index Scan",
		textPlan: "",
		hiddenPlanLines: 0,
		rowCount: 20,
		resultHash: options.hash ?? "20 rows, md5 a",
		genericShape: undefined,
		switchesToGeneric: options.mode === "generic" ? (options.switches ?? true) : undefined,
		indexes: [],
		indexesUsed: [],
	};

	return measurement;
}

function comparison(
	name: string,
	before: Measurement,
	after: Measurement,
	{ generic, second }: { generic?: Measurement; second?: MeasuredPair } = {},
): ScenarioComparison {
	const verdict = decide({ before, after, second, sameInput: false }, { withIndex: false });

	return { scenario: name, before, after, second, beforeGeneric: undefined, afterGeneric: generic, verdict };
}

function scenario(name: string, before: number, after: number, generic?: Measurement): ScenarioComparison {
	return comparison(name, measured(before), measured(after), { generic });
}

function statusOf(comparison: ScenarioComparison, check: string): string | undefined {
	return scenarioChecks([comparison]).find((item) => item.check === check)?.status;
}

describe("verify checks", () => {
	test("a fix that wins on hot but reads 30 times more on cold fails no_regression on cold and is rejected", () => {
		const comparisons = [scenario("hot", 1500, 25), scenario("cold", 45, 1500)];
		const checks = scenarioChecks(comparisons);

		expect(statusOf(comparisons[1] ?? scenario("x", 0, 0), "no_regression")).toBe("fail");
		expect(verifyVerdict(checks, comparisons).decision).toBe("reject");
	});

	test("a growth under 10 % on one scenario is tolerated when another wins: keep", () => {
		const comparisons = [scenario("hot", 1500, 25), scenario("cold", 100, 105)];

		expect(statusOf(comparisons[1] ?? scenario("x", 0, 0), "no_regression")).toBe("pass");
		expect(verifyVerdict(scenarioChecks(comparisons), comparisons).decision).toBe("keep");
	});

	test("different rows fail same_rows", () => {
		const differs = comparison("given", measured(100), measured(10, { hash: "20 rows, md5 b" }));

		expect(statusOf(differs, "same_rows")).toBe("fail");
	});

	test("a generic plan of the candidate that reads far more than its custom plan fails generic_plan", () => {
		const generic = measured(5000, { shape: "0:Seq Scan", mode: "generic" });

		expect(statusOf(scenario("hot", 1500, 25, generic), "generic_plan")).toBe("fail");
		expect(statusOf(scenario("hot", 1500, 25, measured(25, { mode: "generic" })), "generic_plan")).toBe("pass");
	});

	test("3 to 4 buffers on one scenario is no regression, 30 to 40 is", () => {
		expect(statusOf(scenario("rare", 3, 4), "no_regression")).toBe("pass");
		expect(statusOf(scenario("rare", 30, 40), "no_regression")).toBe("fail");
	});

	test("a write whose two rounds disagree on a growth is inconclusive, and no win elsewhere keeps it", () => {
		const changes = [{ table: "public.f", inserted: 0, updated: 9, deleted: 0, hotUpdated: 0 }];
		const write = (buffers: number): Measurement => ({
			...measured(buffers),
			runs: [metrics(buffers - 50), metrics(buffers)],
			changes,
		});
		const unsettled = comparison("hot", write(1500), write(1750), {
			second: { before: write(1700), after: write(1900) },
		});
		const comparisons = [unsettled, scenario("cold", 1500, 25)];
		const checks = scenarioChecks(comparisons);

		expect(statusOf(unsettled, "no_regression")).toBe("inconclusive");
		expect(checks.find(({ check }) => check === "no_regression")?.numbers).toMatchObject({
			buffers_before: 1700,
			buffers_after: 1825,
		});
		expect(verifyVerdict(checks, comparisons)).toMatchObject({ decision: "reject" });
	});

	test("a bad generic plan PostgreSQL never picks on any scenario passes, one it picks on another scenario fails", () => {
		const seqScan = (switches: boolean) => measured(5000, { shape: "0:Seq Scan", mode: "generic", switches });
		const rare = scenario("rare", 1500, 25, seqScan(false));
		const statuses = (hot: ScenarioComparison) =>
			scenarioChecks([hot, rare])
				.filter(({ check }) => check === "generic_plan")
				.map(({ status }) => status);

		expect(statuses(scenario("hot", 5000, 5000, seqScan(false)))).toEqual(["pass", "pass"]);
		expect(statuses(scenario("hot", 5000, 5000, measured(5000, { mode: "generic" })))).toEqual(["pass", "fail"]);
	});

	test("a bad generic plan the baseline already had is not held against the candidate, a worse one is", () => {
		const generic = (buffers: number, switches = true) =>
			measured(buffers, { shape: "0:Seq Scan", mode: "generic", switches });
		const statusAfter = (beforeGeneric: Measurement) =>
			statusOf({ ...scenario("hot", 1500, 25, generic(5000)), beforeGeneric }, "generic_plan");

		expect(statusAfter(generic(5000))).toBe("pass");
		expect(statusAfter(generic(1000))).toBe("fail");
		expect(statusAfter(generic(5000, false))).toBe("fail");
	});

	test("a candidate blocked by an unset visibility map is rejected with the VACUUM to run first", () => {
		const blocked: ScenarioComparison = {
			...scenario("hot", 100, 101),
			verdict: { ...scenario("hot", 100, 101).verdict, vacuumFirst: "users" },
		};

		expect(verifyVerdict(scenarioChecks([blocked]), [blocked]).reason).toContain("run VACUUM (ANALYZE) users");
	});

	test("a candidate that wins nowhere is rejected even without a failed check", () => {
		const comparisons = [scenario("hot", 100, 100), scenario("cold", 50, 50)];

		expect(verifyVerdict(scenarioChecks(comparisons), comparisons).decision).toBe("reject");
	});

	test("write_cost reports the extra WAL of the index and is inconclusive when the sample write failed", () => {
		const sample = (walBytes: number) => ({ walBytes, walRecords: 1, buffers: 10 });
		const cost: WriteCost = {
			index: "CREATE INDEX ON t (a)",
			table: "public.t",
			rows: 100,
			without: { insert: sample(1000), update: sample(500) },
			with: { insert: sample(1800), update: sample(900) },
		};
		const [check] = writeCostChecks([cost]);
		const [failed] = writeCostChecks([{ index: "CREATE INDEX ON t (a)", error: "generated column" }]);

		expect(check?.status).toBe("pass");
		expect(check?.numbers.insert_extra_wal_bytes).toBe(800);
		expect(failed?.status).toBe("inconclusive");
	});
});
