import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, flagOption } from "@packages/kit/command";
import { statementFingerprint } from "@packages/kit/fingerprint";
import { bytes, delta, int, ms, truncate } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { Ui } from "@packages/tui/ui";
import type { Measurement } from "../domain/measurement.ts";
import type { SourceLocation } from "../domain/plan-analysis.ts";
import { type BufferChange, bufferChange, buffersOf, VERDICT_THRESHOLDS } from "../domain/regression.ts";
import type { RowChanges } from "../domain/row-changes.ts";
import type { Verdict } from "../domain/verdict.ts";
import { changedRows } from "../domain/write-effects.ts";
import {
	type CandidateChange,
	candidateInput,
	compareCandidate,
	type HypotheticalResult,
} from "../services/comparison.ts";
import {
	assertCandidate,
	CANDIDATE_INDEX_OPTIONS,
	fileLocation,
	located,
	MEASURE_OPTIONS,
	measureInput,
	QUERY_SOURCE_OPTIONS,
	readCandidate,
	readParams,
	readQuery,
	setupScripts,
} from "../services/query-input.ts";
import { measurementJson, measurementText } from "./report.ts";

export const compareCommand: Command<Session> = {
	name: "compare",
	usage:
		'compare <explain inputs> [--after-file q2.sql] [--index "CREATE INDEX ..."]... [--index-file i.sql]... [--after-setup f.sql]... [--check-results]',
	summary: "baseline vs candidate (rewrite, index, setup) with a keep/reject verdict",
	options: {
		...QUERY_SOURCE_OPTIONS,
		...MEASURE_OPTIONS,
		"after-file": { type: "string" },
		...CANDIDATE_INDEX_OPTIONS,
		"after-setup": { type: "string", multiple: true },
		"check-results": { type: "boolean" },
	},
	help: [
		"  --after-file q2.sql  candidate rewrite of the query (same params)",
		'  --index "DDL"        repeatable: candidate index, hypothetical pass with hypopg when installed, then a real one',
		"  --index-file i.sql   repeatable: candidate index read from a file, as --index",
		"  --after-setup f.sql  repeatable: extra setup for the candidate only (statistics, SET LOCAL work_mem...)",
		"  --check-results      also compare the rows (md5 of the rows sorted as text) and, for a rewrite, the order its",
		"                       ORDER BY asks for (rows tied for it may swap), not only the row count; a rewrite that drops",
		"                       the ORDER BY is refused without it too",
		"  --write              a rewrite must change the same rows to the same content, in every table reached (as in verify)",
		"  verdict (buffers decide, they are reproducible): keep when results match, the plan uses the index",
		"           (when given) and shared hit + read drop >= 10 % and 4 blocks; reject whatever the buffers when the",
		"           candidate starts to spill to disk (or spills > 10 % more), or when every warm run of two rounds is",
		"           slower by >= 30 %; keep (time only) when buffers do not grow and every warm run of two rounds is",
		"           faster by >= 30 %; else reject (noise) or, when the index could serve an index only scan on a table",
		'           whose visibility map covers under 50 % of its pages, reject "visibility map set" with vacuumFirst:',
		"           VACUUM (ANALYZE) it, then rerun",
		"  time     decides only with 4 warm runs a side (--runs 5), a gap of 1 ms, and a second round, baseline then",
		"           candidate, that says the same; never when statement, settings and plan are the same",
		"  writes   each run of a write of many rows leaves dead rows the next one reads: a second round is compared too, and",
		"           the verdict is reject, not conclusive, when the rounds disagree or the plan changed on those rows",
		"  verdict thresholds:",
		...VERDICT_THRESHOLDS.map(([name, value, meaning]) => `    ${name} = ${value}: ${meaning}`),
	].join("\n"),
	run: async (context) => {
		const query = await readQuery(context.values, context.cwd);
		const candidate = readCandidate(context.values, context.cwd, query);
		const params = readParams(context.values);

		assertCandidate("compare", query, candidate);

		return runComparison(context, query, params, candidate, fileLocation(context.values, query));
	},
};

export async function runComparison(
	context: CommandContext<Session>,
	query: MeasuredQuery,
	params: unknown[],
	candidate: CandidateChange,
	location?: SourceLocation,
) {
	const baseline = measureInput(context, query, params, "custom");
	const compared = await compareCandidate(
		await context.connect(),
		baseline,
		candidateInput(baseline, {
			...candidate,
			addedSetups: setupScripts(candidate.setupPaths, "after-setup", context.cwd),
		}),
	);
	const before = located(compared.before, query.text, location);
	const afterMeasurement = located(compared.after, candidate.query.text, candidate.location);
	const { verdict, hypothetical, proof } = compared;
	const full = flagOption(context.values, "full");

	return {
		text: comparisonText(context.ui, { query, after: candidate.query, params }, before, afterMeasurement, {
			verdict,
			hypothetical,
			rowChanges: proof?.changes,
			buffers: bufferChange(compared),
		}),
		json: {
			query: query.text,
			candidateQuery: candidate.query.text,
			params,
			hypothetical,
			before: measurementJson(before, full),
			after: measurementJson(afterMeasurement, full),
			rowChanges: proof && rowChangesJson(proof.changes),
			verdict,
		} satisfies CommandResult<"compare">,
		findings: afterMeasurement.findings,
		statements: [statementFingerprint(query.text)],
		verdicts: [verdict.decision],
	};
}

function rowChangesJson({ status, reason, excluded, numbers }: RowChanges) {
	return { status, reason, excluded, numbers };
}

interface ComparedQueries {
	query: MeasuredQuery;
	after: MeasuredQuery;
	params: unknown[];
}

interface ComparisonOutcome {
	verdict: Verdict;
	hypothetical: HypotheticalResult | undefined;
	rowChanges: RowChanges | undefined;
	buffers: BufferChange;
}

function comparisonText(
	ui: Ui,
	{ query, after, params }: ComparedQueries,
	before: Measurement,
	candidate: Measurement,
	{ verdict, hypothetical, rowChanges, buffers }: ComparisonOutcome,
): string {
	const rewrite = after === query ? [] : [ui.field("candidate query", truncate(after.text, 300))];
	const parts = [
		[ui.field("query", truncate(query.text, 300)), ...rewrite, ui.field("params", JSON.stringify(params))].join("\n"),
		ui.section(
			"Before / after",
			`${ui.table(["metric", "before", "after", "delta"], deltaRows(before, candidate, buffers, ui))}${bufferBars(before, candidate, buffers, ui)}`,
		),
		ui.section("Verdict", ui.box(`${ui.verdict(verdict.decision, verdict.reason)}\n${ui.field("rule", verdict.rule)}`)),
	];

	if (rowChanges) parts.push(ui.section("Changed rows", `${rowChanges.status}: ${rowChanges.reason}`));

	if (hypothetical) parts.push(ui.section("Hypothetical pass (hypopg)", hypotheticalText(hypothetical)));

	parts.push(
		measurementText(before, "Before (custom plan)", ui),
		measurementText(candidate, "After (custom plan)", ui),
	);

	return `${parts.join("\n")}${ui.recap(`${ui.badge(verdict.decision)}  ${verdict.reason}`)}`;
}

interface ComparedMetric {
	label: string;
	value: (measurement: Measurement) => number;
	format: (value: number) => string;
	change: (before: number, after: number) => string;
}

const EXECUTION: ComparedMetric = {
	label: "execution (median)",
	value: ({ median }) => median.executionMs,
	format: ms,
	change: delta,
};
const BUFFERS: ComparedMetric = { label: "buffers hit+read", value: buffersOf, format: int, change: delta };
const COMPARED_METRICS: ComparedMetric[] = [
	EXECUTION,
	{ label: "planning (median)", value: ({ median }) => median.planningMs, format: ms, change: delta },
	BUFFERS,
	{ label: "shared read", value: ({ median }) => median.sharedRead, format: int, change: delta },
	{
		label: "temp read+written",
		value: ({ median }) => median.tempRead + median.tempWritten,
		format: int,
		change: () => "",
	},
	{
		label: "rows",
		value: ({ rowCount }) => rowCount,
		format: int,
		change: (before, after) => (before === after ? "same" : "DIFFERENT"),
	},
];

const WRITE_METRICS: ComparedMetric[] = [
	{
		label: "rows changed",
		value: ({ changes = [] }) => changes.reduce((total, change) => total + changedRows(change), 0),
		format: int,
		change: (before, after) => (before === after ? "same" : "DIFFERENT"),
	},
	{
		label: "updates that stay HOT",
		value: ({ changes = [] }) => changes.reduce((total, { hotUpdated }) => total + hotUpdated, 0),
		format: int,
		change: delta,
	},
	{ label: "trigger buffers", value: ({ median }) => median.triggerBuffers ?? 0, format: int, change: delta },
	{ label: "WAL", value: ({ median }) => median.walBytes ?? 0, format: bytes, change: delta },
];

function metricChange({ value, format, change }: ComparedMetric, baseline: Measurement, candidate: Measurement) {
	const before = value(baseline);
	const after = value(candidate);

	return { before, after, beforeText: format(before), afterText: format(after), change: change(before, after) };
}

function settledChange({ before, after }: BufferChange) {
	return { before, after, beforeText: int(before), afterText: int(after), change: delta(before, after) };
}

function bufferBars(before: Measurement, candidate: Measurement, buffers: BufferChange, ui: Ui): string {
	return ui.deltaBars([
		{ label: "buffers", ...settledChange(buffers) },
		{ label: "time", ...metricChange(EXECUTION, before, candidate) },
	]);
}

function deltaRows(before: Measurement, candidate: Measurement, buffers: BufferChange, ui: Ui): string[][] {
	const metrics = before.changes || candidate.changes ? [...COMPARED_METRICS, ...WRITE_METRICS] : COMPARED_METRICS;

	return metrics.flatMap((metric) => {
		const { beforeText, afterText, change } = metricChange(metric, before, candidate);
		const row = [metric.label, beforeText, afterText, ui.change(change)];

		return metric === BUFFERS && buffers.overTwoRounds ? [row, settledRow(buffers, ui)] : [row];
	});
}

function settledRow(buffers: BufferChange, ui: Ui): string[] {
	const { beforeText, afterText, change } = settledChange(buffers);

	return ["buffers over two rounds", beforeText, afterText, ui.change(change)];
}

function hypotheticalText(result: HypotheticalResult): string {
	if (!result.available) return result.note;

	return `${result.note}: estimated cost ${result.costBefore} -> ${result.costAfter}, used ${result.used?.join(", ") || "none"}`;
}
