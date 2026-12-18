import { describeError, sqlstateOf, UsageError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import { measure } from "../infrastructure/measure.ts";
import type { MeasureSettings } from "./query-input.ts";

interface DerivedScenario {
	name: string;
	params: unknown[];
}

export interface RefusedScenario {
	name: string;
	reason: string;
}

const REFUSED_VALUES = /^(21|22|23|P0)/;

export async function runnableScenarios<S extends DerivedScenario>(
	session: Session,
	settings: MeasureSettings,
	query: MeasuredQuery,
	scenarios: S[],
): Promise<{ scenarios: S[]; refused: RefusedScenario[] }> {
	if (query.effect !== "write") return { scenarios, refused: [] };

	const runnable: S[] = [];
	const refused: RefusedScenario[] = [];

	for (const scenario of scenarios) {
		const reason = scenario.name === "given" ? undefined : await refusal(session, settings, query, scenario.params);

		if (reason === undefined) runnable.push(scenario);
		else refused.push({ name: scenario.name, reason });
	}

	if (runnable.length === 0)
		throw new UsageError(
			`the write fails on every set of values derived from the catalog (${refusedText(refused)}). Pass --params '[...]' with values it accepts.`,
		);

	return { scenarios: runnable, refused };
}

export function refusedText(refused: RefusedScenario[]): string {
	return refused.map(({ name, reason }) => `${name}: ${reason}`).join("; ");
}

async function refusal(
	session: Session,
	settings: MeasureSettings,
	query: MeasuredQuery,
	params: unknown[],
): Promise<string | undefined> {
	try {
		await measure(session, { ...settings, checkResults: false, runs: 1, query, params, mode: "custom" });

		return undefined;
	} catch (error) {
		if (REFUSED_VALUES.test(sqlstateOf(error) ?? "")) return describeError(error);

		throw error;
	}
}
