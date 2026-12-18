import { type Measurement, runBuffers } from "./measurement.ts";
import { type Finding, GENERIC_WORSE_FACTOR } from "./plan-analysis.ts";

/** A finding of an investigation dossier, with the scenario it was measured on (`hot custom`, `all`). */
export type DossierFinding = Finding & { scenario: string };

/** One measured scenario of an investigation: its name, the plan mode and the measurement. */
export interface ScenarioRun {
	scenario: string;
	mode: "custom" | "generic";
	measurement: Measurement;
}

/**
 * `generic_plan_worse`: per scenario, the generic plan has another shape than the custom one and its
 * median buffers exceed `GENERIC_WORSE_FACTOR` times the custom ones.
 */
export function genericWorse(measured: ScenarioRun[]): DossierFinding[] {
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
				hint: "the generic plan (prepared statements after 5 executions) reads far more: plan_cache_mode = force_custom_plan for this statement, or an index serving every value",
				scenario: `${generic.scenario} generic`,
			},
		];
	});
}

/** `n_plus_one`: the statement at `position` ran `calls` times with different params (Drizzle --run). */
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
