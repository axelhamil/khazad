import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, type CommandOutput, flagOption } from "@packages/kit/command";
import { statementFingerprint } from "@packages/kit/fingerprint";
import { int, ms } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { Ui } from "@packages/tui/ui";
import type { Measurement, PlanMode } from "../domain/measurement.ts";
import type { SourceLocation } from "../domain/plan-analysis.ts";
import { buffersOf } from "../domain/regression.ts";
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
	summary: "measure one query: first run, warm medians, findings, plan",
	options: { ...QUERY_SOURCE_OPTIONS, ...MEASURE_OPTIONS },
	help: [
		"  --params '[1,\"a\"]'  JSON array bound to $1..$n (planned with the real values: custom plan)",
		"  --runs N            EXPLAIN ANALYZE runs (default 5): the first apart, median of runs 2..N",
		"  --setup f.sql       repeatable, runs first in the same rolled-back transaction (seed, CREATE INDEX, SET LOCAL),",
		"                      after SELECT setseed(0.42): seed with random() + generate_series for reproducible data,",
		"                      never gen_random_uuid() for anything that drives the distribution",
		"  --write             allow INSERT, UPDATE, DELETE, MERGE and row locks (FOR UPDATE...): run for real, each run rolled",
		"                      back; adds the rows changed per table, WAL, HOT updates and the blocks read by foreign key",
		"                      checks and triggers, which no plan node shows and the buffers count",
		"  --generic           also measure the generic plan of a prepared statement, and say whether PostgreSQL would pick",
		"                      it after 5 executions on these parameters",
		"  --analyze t1,t2     ANALYZE these tables inside the transaction first (reltuples, relpages and the analyze",
		"                      counters stay refreshed after the rollback: they are updated in place)",
		"  --full              keep the whole text plan (and raw JSON plan with --json)",
	].join("\n"),
	run: async (context) => {
		const query = await readQuery(context.values, context.cwd);

		return explainQuery(context, query, readParams(context.values), fileLocation(context.values, query));
	},
};

export async function explainQuery(
	context: CommandContext<Session>,
	query: MeasuredQuery,
	params: unknown[],
	location?: SourceLocation,
): Promise<CommandOutput & { json: CommandResult<"explain"> }> {
	const measured = async (mode: PlanMode) =>
		located(await measure(await context.connect(), measureInput(context, query, params, mode)), query.text, location);
	const custom = await measured("custom");
	const generic = flagOption(context.values, "generic") ? await measured("generic") : undefined;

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
	const choice = generic.switchesToGeneric
		? "a prepared statement (Drizzle .prepare(), named statements) switches to it after 5 executions on these parameters"
		: "PostgreSQL keeps custom plans after 5 executions on these parameters";
	const verdict = differs
		? `generic plan DIFFERS from the custom plan: ${choice}`
		: "generic plan has the same shape as the custom plan";
	const rows = [
		["execution", ms(custom.median.executionMs), ms(generic.median.executionMs)],
		["planning", ms(custom.median.planningMs), ms(generic.median.planningMs)],
		["shared hit+read", int(buffersOf(custom)), int(buffersOf(generic))],
	];

	const tone = differs && generic.switchesToGeneric ? "warn" : "muted";

	return ui.section(
		"Custom vs generic",
		`${ui.tone(verdict, tone)}\n${ui.table(["median", "custom", "generic"], rows)}`,
	);
}
