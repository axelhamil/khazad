import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, flagOption, listOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { statementFingerprint } from "@packages/kit/fingerprint";
import { delta, int, ms, section, table, truncate } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import { assertMeasurableQuery, type MeasuredQuery } from "@packages/pg/guard";
import type { Measurement } from "../domain/measurement.ts";
import type { SourceLocation } from "../domain/plan-analysis.ts";
import { buffersOf, type Verdict } from "../domain/verdict.ts";
import type { MeasureInput } from "../infrastructure/measure.ts";
import { type CandidateChange, compareCandidate, type HypotheticalResult } from "../services/comparison.ts";
import {
	fileLocation,
	located,
	MEASURE_OPTIONS,
	measureInput,
	QUERY_SOURCE_OPTIONS,
	readParams,
	readQuery,
	readText,
	setupScripts,
} from "../services/query-input.ts";
import { measurementJson, measurementText } from "./report.ts";

export const compareCommand: Command<Session> = {
	name: "compare",
	usage:
		'compare <explain inputs> [--after-file q2.sql] [--index "CREATE INDEX ..."]... [--after-setup f.sql]... [--check-results]',
	summary: "baseline vs candidate (rewrite, index, setup) with a keep/reject verdict",
	options: {
		...QUERY_SOURCE_OPTIONS,
		...MEASURE_OPTIONS,
		"after-file": { type: "string" },
		index: { type: "string", multiple: true },
		"after-setup": { type: "string", multiple: true },
		"check-results": { type: "boolean" },
	},
	help: [
		"  --after-file q2.sql  candidate rewrite of the query (same params)",
		'  --index "DDL"        repeatable: candidate index, hypothetical pass with hypopg when installed, then a real one',
		"  --after-setup f.sql  repeatable: extra setup for the candidate only (statistics, SET LOCAL work_mem...)",
		"  --check-results      also compare the rows (md5 of an ordered aggregate), not only the row count",
		"  verdict (buffers decide, they are reproducible): keep when results match, the plan uses the index",
		"           (when given) and shared hit + read drop >= 10 %; keep (time only) when buffers do not grow and",
		"           the slowest warm run after beats the fastest warm run before by >= 30 %; else reject (noise)",
	].join("\n"),
	run: async (context) => {
		const query = await readQuery(context.values, context.cwd);
		const afterFile = stringOption(context.values, "after-file");
		const after = afterFile
			? assertMeasurableQuery(readText(afterFile, context.cwd), afterFile, flagOption(context.values, "write"))
			: query;
		const location = fileLocation(context.values, query);
		const candidate: CandidateChange = {
			query: after,
			indexes: listOption(context.values, "index"),
			setupPaths: listOption(context.values, "after-setup"),
			location: afterFile ? { file: afterFile, line: after.line } : location,
		};

		return runComparison(context, query, readParams(context.values), candidate, location);
	},
};

/**
 * Measures the baseline and the candidate in two separate rolled-back transactions with the same
 * parameters and runs, then renders the verdict. Shared with the drizzle command. `location` (the
 * `--file` line) and `candidate.location` are stamped on the findings of each side when known.
 */
export async function runComparison(
	context: CommandContext<Session>,
	query: MeasuredQuery,
	params: unknown[],
	candidate: CandidateChange,
	location?: SourceLocation,
) {
	const unchanged = candidate.query === query && candidate.indexes.length === 0 && candidate.setupPaths.length === 0;

	if (unchanged) throw new UsageError("compare needs a candidate: --after-file, --index or --after-setup.");

	const baselineInput = measureInput(context.values, context.cwd, query, params, "custom");
	const candidateInput: MeasureInput = {
		...measureInput(context.values, context.cwd, candidate.query, candidate.params ?? params, "custom"),
		indexes: candidate.indexes,
		setups: [...baselineInput.setups, ...setupScripts(candidate.setupPaths, "after-setup", context.cwd)],
	};
	const compared = await compareCandidate(await context.connect(), baselineInput, candidateInput);
	const before = located(compared.before, query.text, location);
	const afterMeasurement = located(compared.after, candidate.query.text, candidate.location);
	const { verdict, hypothetical } = compared;
	const full = flagOption(context.values, "full");

	return {
		text: comparisonText(query, candidate.query, params, before, afterMeasurement, verdict, hypothetical),
		json: {
			query: query.text,
			candidateQuery: candidate.query.text,
			params,
			hypothetical,
			before: measurementJson(before, full),
			after: measurementJson(afterMeasurement, full),
			verdict,
		} satisfies CommandResult<"compare">,
		findings: afterMeasurement.findings,
		statements: [statementFingerprint(query.text)],
		verdicts: [verdict.decision],
	};
}

function comparisonText(
	query: MeasuredQuery,
	after: MeasuredQuery,
	params: unknown[],
	before: Measurement,
	candidate: Measurement,
	verdict: Verdict,
	hypothetical: HypotheticalResult | undefined,
): string {
	const rewrite = after === query ? "" : `\ncandidate query: ${truncate(after.text, 300)}`;
	const rows = [
		[
			"execution (median)",
			ms(before.median.executionMs),
			ms(candidate.median.executionMs),
			delta(before.median.executionMs, candidate.median.executionMs),
		],
		[
			"planning (median)",
			ms(before.median.planningMs),
			ms(candidate.median.planningMs),
			delta(before.median.planningMs, candidate.median.planningMs),
		],
		[
			"buffers hit+read",
			int(buffersOf(before)),
			int(buffersOf(candidate)),
			delta(buffersOf(before), buffersOf(candidate)),
		],
		[
			"shared read",
			int(before.median.sharedRead),
			int(candidate.median.sharedRead),
			delta(before.median.sharedRead, candidate.median.sharedRead),
		],
		[
			"temp read+written",
			int(before.median.tempRead + before.median.tempWritten),
			int(candidate.median.tempRead + candidate.median.tempWritten),
			"",
		],
		[
			"rows",
			int(before.rowCount),
			int(candidate.rowCount),
			before.rowCount === candidate.rowCount ? "same" : "DIFFERENT",
		],
	];
	const parts = [
		`query: ${truncate(query.text, 300)}${rewrite}\nparams: ${JSON.stringify(params)}`,
		section("Before / after", table(["metric", "before", "after", "delta"], rows)),
		section("Verdict", `${verdict.decision.toUpperCase()}: ${verdict.reason}\nrule: ${verdict.rule}`),
	];

	if (hypothetical) parts.push(section("Hypothetical pass (hypopg)", hypotheticalText(hypothetical)));

	parts.push(measurementText(before, "Before (custom plan)"), measurementText(candidate, "After (custom plan)"));

	return parts.join("\n");
}

function hypotheticalText(result: HypotheticalResult): string {
	if (!result.available) return result.note;

	return `${result.note}: estimated cost ${result.costBefore} -> ${result.costAfter}, used ${result.used?.join(", ") || "none"}`;
}
