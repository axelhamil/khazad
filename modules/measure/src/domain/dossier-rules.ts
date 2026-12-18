import { type Measurement, type PlanMode, runBuffers } from "./measurement.ts";
import { type Finding, GENERIC_WORSE_FACTOR } from "./plan-analysis.ts";

export type DossierFinding = Finding & { scenario: string };

export interface ScenarioRun {
	scenario: string;
	mode: PlanMode;
	measurement: Measurement;
}

export function genericWorse(measured: ScenarioRun[]): DossierFinding[] {
	if (!measured.some(({ measurement }) => measurement.switchesToGeneric)) return [];

	return measured.flatMap((generic) => {
		const custom = measured.find((item) => item.scenario === generic.scenario && item.mode === "custom");

		if (generic.mode !== "generic" || !custom) return [];

		const customBuffers = runBuffers(custom.measurement.median);
		const genericBuffers = runBuffers(generic.measurement.median);

		if (generic.measurement.planShape === custom.measurement.planShape) return [];

		if (genericBuffers <= customBuffers * GENERIC_WORSE_FACTOR) return [];

		return [
			{
				rule: "generic_plan_worse",
				node: "query",
				path: "",
				costMs: 0,
				buffers: genericBuffers,
				numbers: { custom_buffers: customBuffers, generic_buffers: genericBuffers },
				hint: "PostgreSQL switches a prepared statement to this generic plan after 5 executions, and it reads far more: plan_cache_mode = force_custom_plan for this statement, or an index serving every value",
				scenario: `${generic.scenario} generic`,
			},
		];
	});
}

export function nPlusOne(calls: number, position: number): DossierFinding[] {
	if (calls <= 1) return [];

	return [
		{
			rule: "n_plus_one",
			node: `statement ${position}`,
			path: "",
			costMs: 0,
			buffers: 0,
			numbers: { calls },
			hint: `the same statement runs ${calls} times with different params: batch it (inArray, a join, or db.query with relations)`,
			scenario: "all",
		},
	];
}
