import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, type CommandOutput, flagOption } from "@packages/kit/command";
import { statementFingerprint } from "@packages/kit/fingerprint";
import { int, ms } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { Ui } from "@packages/tui/ui";
import type { Measurement } from "../domain/measurement.ts";
import type { SourceLocation } from "../domain/plan-analysis.ts";
import { measure } from "../infrastructure/measure.ts";
import {
	fileLocation,
	located,
	MEASURE_OPTIONS,
	measureInput,
	QUERY_SOURCE_OPTIONS,
	readParams,
	readQuery,
} from "../services/query-input.ts";
import { measurementJson, measurementRecap, measurementText, queryHeader } from "./report.ts";

export const explainCommand: Command<Session> = {
	name: "explain",
	usage:
		'explain (--file q.sql | -e "SQL" | stdin) [--params JSON] [--runs N] [--setup f.sql]... [--write] [--generic] [--analyze t1,t2] [--full]',
	summary: "measure one query: cold run, warm medians, findings, plan",
	options: { ...QUERY_SOURCE_OPTIONS, ...MEASURE_OPTIONS },
	help: [
		"  --params '[1,\"a\"]'  JSON array bound to $1..$n (planned with the real values: custom plan)",
		"  --runs N            EXPLAIN ANALYZE runs (default 5): run 1 = cold, median of runs 2..N",
		"  --setup f.sql       repeatable, runs first in the same rolled-back transaction (seed, CREATE INDEX, SET LOCAL),",
		"                      after SELECT setseed(0.42): seed with random() + generate_series for reproducible data,",
		"                      never gen_random_uuid() for anything that drives the distribution",
		"  --write             allow DML or row locks (still rolled back, each run isolated, WAL added)",
		"  --generic           also measure the generic plan (prepared statements after 5 executions)",
		"  --analyze t1,t2     ANALYZE these tables inside the transaction first (reltuples, relpages and the analyze",
		"                      counters stay refreshed after the rollback: they are updated in place)",
		"  --full              keep the whole text plan (and raw JSON plan with --json)",
	].join("\n"),
	run: async (context) => {
		const query = await readQuery(context.values, context.cwd);

		return explainQuery(context, query, readParams(context.values), fileLocation(context.values, query));
	},
};

/**
 * Measures the custom plan (and the generic one with --generic) of a validated query, then renders it.
 * Shared with the drizzle command through the QueryMeasurer port. `location` (the `--file` line) is
 * stamped on every finding when known.
 */
export async function explainQuery(
	context: CommandContext<Session>,
	query: MeasuredQuery,
	params: unknown[],
	location?: SourceLocation,
): Promise<CommandOutput & { json: CommandResult<"explain"> }> {
	const custom = located(
		await measure(await context.connect(), measureInput(context, query, params, "custom")),
		query.text,
		location,
	);
	const generic = flagOption(context.values, "generic")
		? located(
				await measure(await context.connect(), measureInput(context, query, params, "generic")),
				query.text,
				location,
			)
		: undefined;

	return explainOutput(context, query, params, custom, generic);
}

function explainOutput(
	context: Pick<CommandContext<Session>, "values" | "ui">,
	query: MeasuredQuery,
	params: unknown[],
	custom: Measurement,
	generic: Measurement | undefined,
) {
	const { ui } = context;
	const full = flagOption(context.values, "full");
	const parts = [queryHeader(ui, query, params), measurementText(custom, "Custom plan (real parameter values)", ui)];

	if (generic) parts.push(genericComparison(custom, generic, ui), measurementText(generic, "Generic plan", ui));

	const recap = ui.recap(measurementRecap(custom, ui));

	return {
		text: `${parts.join("\n")}${recap}`,
		json: {
			query: query.text,
			params,
			custom: measurementJson(custom, full),
			generic: generic ? measurementJson(generic, full) : undefined,
			genericPlanDiffers: generic ? generic.planShape !== custom.planShape : undefined,
		} satisfies CommandResult<"explain">,
		findings: [...custom.findings, ...(generic?.findings ?? [])],
		statements: [statementFingerprint(query.text)],
	};
}

function genericComparison(custom: Measurement, generic: Measurement, ui: Ui): string {
	const differs = custom.planShape !== generic.planShape;
	const verdict = differs
		? "generic plan DIFFERS from the custom plan: a prepared statement (Drizzle .prepare(), named statements) switches to it after 5 executions"
		: "generic plan has the same shape as the custom plan";
	const rows = [
		["execution", ms(custom.median.executionMs), ms(generic.median.executionMs)],
		["planning", ms(custom.median.planningMs), ms(generic.median.planningMs)],
		[
			"shared hit+read",
			int(custom.median.sharedHit + custom.median.sharedRead),
			int(generic.median.sharedHit + generic.median.sharedRead),
		],
	];

	const tone = differs ? "warn" : "muted";

	return ui.section(
		"Custom vs generic",
		`${ui.tone(verdict, tone)}\n${ui.table(["median", "custom", "generic"], rows)}`,
	);
}
