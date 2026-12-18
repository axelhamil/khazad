import { describe, expect, test } from "bun:test";
import { genericWorse, nPlusOne, type ScenarioRun } from "../domain/dossier-rules.ts";
import type { Measurement, RunMetrics } from "../domain/measurement.ts";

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
		rows: 1,
	};
}

function run(
	mode: "custom" | "generic",
	buffers: number,
	planShape: string,
	scenario = "hot",
	switches = true,
): ScenarioRun {
	const median = metrics(buffers);
	const measurement: Measurement = {
		mode,
		explainOptions: [],
		cold: median,
		median,
		runs: [median],
		findings: [],
		unindexedChecks: [],
		plan: {},
		planShape,
		textPlan: "",
		hiddenPlanLines: 0,
		rowCount: 1,
		resultHash: undefined,
		genericShape: undefined,
		switchesToGeneric: mode === "generic" ? switches : undefined,
		indexes: [],
		indexesUsed: [],
	};

	return { scenario, mode, measurement };
}

describe("generic_plan_worse", () => {
	test("fires when the generic plan has another shape and reads more than 1.5 times the custom buffers", () => {
		const [finding] = genericWorse([run("custom", 100, "Index Scan"), run("generic", 151, "Seq Scan")]);

		expect(finding?.rule).toBe("generic_plan_worse");
		expect(finding?.scenario).toBe("hot generic");
		expect(finding?.numbers).toEqual({ custom_buffers: 100, generic_buffers: 151 });
	});

	test("stays silent at 1.5 times or with the same plan shape", () => {
		expect(genericWorse([run("custom", 100, "Index Scan"), run("generic", 150, "Seq Scan")])).toEqual([]);
		expect(genericWorse([run("custom", 100, "Seq Scan"), run("generic", 900, "Seq Scan")])).toEqual([]);
	});
});

describe("generic_plan_worse and the choice of the server", () => {
	const bad = [run("custom", 100, "Index Scan", "rare"), run("generic", 900, "Seq Scan", "rare", false)];

	test("stays silent when PostgreSQL keeps custom plans on every measured value", () => {
		expect(genericWorse(bad)).toEqual([]);
		expect(genericWorse([...bad, run("generic", 900, "Seq Scan", "hot", false)])).toEqual([]);
	});

	test("fires on the rare value when the executions on the hot one make the server switch", () => {
		const hot = [run("custom", 900, "Seq Scan", "hot"), run("generic", 900, "Seq Scan", "hot", true)];

		expect(genericWorse([...hot, ...bad]).map(({ scenario }) => scenario)).toEqual(["rare generic"]);
	});
});

describe("n_plus_one", () => {
	test("fires on a statement run more than once, silent on a single call", () => {
		expect(nPlusOne(5, 2).map((finding) => [finding.rule, finding.node, finding.numbers])).toEqual([
			["n_plus_one", "statement 2", { calls: 5 }],
		]);
		expect(nPlusOne(1, 1)).toEqual([]);
	});
});
