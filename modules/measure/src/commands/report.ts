import { SARIF_LEVEL } from "@packages/contract/sarif";
import { bytes, int, ms, pct, truncate } from "@packages/kit/format";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { FindingItem, Ui } from "@packages/tui/ui";
import type { Measurement, RunMetrics } from "../domain/measurement.ts";
import type { Finding } from "../domain/plan-analysis.ts";
import { buffersOf } from "../domain/regression.ts";
import type { TableChanges } from "../domain/write-effects.ts";

interface MetricRow {
	label: string;
	value: (metrics: RunMetrics) => string;
}

const METRIC_ROWS: MetricRow[] = [
	{ label: "execution", value: (m) => ms(m.executionMs) },
	{ label: "planning", value: (m) => ms(m.planningMs) },
	{ label: "shared hit", value: (m) => int(m.sharedHit) },
	{ label: "shared read", value: (m) => int(m.sharedRead) },
	{ label: "shared dirtied", value: (m) => int(m.sharedDirtied) },
	{ label: "shared written", value: (m) => int(m.sharedWritten) },
	{ label: "temp read", value: (m) => int(m.tempRead) },
	{ label: "temp written", value: (m) => int(m.tempWritten) },
	{ label: "jit", value: (m) => ms(m.jitMs) },
	{
		label: "serialize",
		value: (m) => (m.serializeMs === undefined ? "-" : `${ms(m.serializeMs)} / ${bytes((m.serializeKb ?? 0) * 1024)}`),
	},
	{ label: "rows", value: (m) => int(m.rows) },
];
const WRITE_ROWS: MetricRow[] = [
	{ label: "trigger buffers", value: (m) => int(m.triggerBuffers) },
	{ label: "WAL", value: (m) => `${int(m.walRecords)} records / ${bytes(m.walBytes ?? 0)}` },
	{ label: "WAL page images", value: (m) => int(m.walFpi) },
];

function metricsTable(measurement: Measurement, ui: Ui): string {
	const warmRuns = measurement.runs.length > 1 ? `median runs 2..${measurement.runs.length}` : "run 1";

	return ui.table(
		["metric", "first run", warmRuns],
		[...METRIC_ROWS, ...(measurement.changes ? WRITE_ROWS : [])].map((row) => [
			row.label,
			row.value(measurement.cold),
			row.value(measurement.median),
		]),
	);
}

export function queryHeader(ui: Ui, query: MeasuredQuery, params: unknown[]): string {
	return `${ui.field("query", truncate(query.text, 300))}\n${ui.field("params", JSON.stringify(params))}`;
}

function findingParts(finding: Finding): { where: string; numbers: string } {
	const numbers = Object.entries(finding.numbers)
		.map(([key, value]) => `${key}=${value}`)
		.join(" ");
	const node = finding.path ? `${finding.node} [${finding.path}]` : finding.node;
	const at = finding.location ? ` at ${finding.location.file}:${finding.location.line}` : "";

	return { where: `${node}${at}`, numbers };
}

export function findingItem(finding: Finding, scenario?: string, extra = ""): FindingItem {
	const { where, numbers } = findingParts(finding);

	return {
		severity: SARIF_LEVEL[finding.rule],
		label: scenario ? `${finding.rule} (${scenario})` : finding.rule,
		detail: `${where}${extra} ${numbers}`,
		hint: finding.hint,
	};
}

export function measurementRecap(measurement: Measurement, ui: Ui): string {
	const timing = ui.tone(
		`median ${ms(measurement.median.executionMs)}, ${int(buffersOf(measurement))} buffers`,
		"muted",
	);

	return `${findingsCount(measurement.findings, ui)}  ${timing}`;
}

function findingsCount(findings: Finding[], ui: Ui): string {
	if (findings.length === 0) return ui.tone("no finding", "good");

	const errors = findings.filter((finding) => SARIF_LEVEL[finding.rule] === "error").length;
	const others = findings.length - errors;
	const parts = [
		...(errors > 0 ? [ui.tone(`${errors} ${errors === 1 ? "error" : "errors"}`, "bad")] : []),
		...(others > 0 ? [ui.tone(`${others} ${others === 1 ? "warning" : "warnings"}`, "warn")] : []),
	];

	return parts.join(", ");
}

function findingsText(findings: Finding[], ui: Ui): string {
	if (findings.length === 0) return "none";

	return ui.findings(findings.map((finding) => findingItem(finding)));
}

export function measurementText(measurement: Measurement, title: string, ui: Ui): string {
	const parts = [
		ui.section(`${title}, EXPLAIN (${measurement.explainOptions.join(", ")})`, metricsTable(measurement, ui)),
		ui.section(`Findings (${measurement.findings.length})`, findingsText(measurement.findings, ui)),
	];

	if (measurement.changes) parts.push(ui.section("Rows changed by one run", changesTable(measurement.changes, ui)));

	if (measurement.indexes.length > 0) parts.push(ui.section("Candidate indexes", indexesText(measurement, ui)));

	if (measurement.resultHash) parts.push(ui.section("Result check", measurement.resultHash));

	const hidden = measurement.hiddenPlanLines > 0 ? `\n... ${measurement.hiddenPlanLines} more lines (--full)` : "";

	parts.push(ui.section("Plan", `${ui.plan(measurement.textPlan)}${hidden}`));

	if (measurement.genericShape) parts.push(ui.section("EXPLAIN (GENERIC_PLAN) shape", measurement.genericShape));

	return parts.join("\n");
}

function changesTable(changes: TableChanges[], ui: Ui): string {
	if (changes.length === 0) return "none";

	return ui.table(
		["table", "inserted", "updated", "HOT", "deleted"],
		changes.map(({ table, inserted, updated, deleted, hotUpdated }) => [
			table,
			int(inserted),
			int(updated),
			updated === 0 ? "-" : pct(hotUpdated / updated),
			int(deleted),
		]),
	);
}

function indexesText(measurement: Measurement, ui: Ui): string {
	return ui.table(
		["index", "size", "used by plan", "ddl"],
		measurement.indexes.map((index) => [
			index.name,
			bytes(index.sizeBytes),
			index.used ? "yes" : "no",
			truncate(index.ddl, 80),
		]),
	);
}

export function measurementJson(measurement: Measurement, full: boolean) {
	const { plan, unindexedChecks, unseenWrites, runShapes, ...rest } = measurement;

	return full ? { ...rest, plan } : rest;
}
