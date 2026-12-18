import { bytes, int, ms, section, table, truncate } from "@packages/kit/format";
import type { Measurement, RunMetrics } from "../domain/measurement.ts";
import type { Finding } from "../domain/plan-analysis.ts";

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

function metricsTable(measurement: Measurement): string {
	const warmRuns = measurement.runs.length > 1 ? `median runs 2..${measurement.runs.length}` : "run 1";

	return table(
		["metric", "cold (run 1)", warmRuns],
		METRIC_ROWS.map((row) => [row.label, row.value(measurement.cold), row.value(measurement.median)]),
	);
}

/**
 * Node (with its path when nested, then `at file:line` when its source is known) and `key=value` numbers
 * of a finding, shared by every findings block.
 */
export function findingParts(finding: Finding): { where: string; numbers: string } {
	const numbers = Object.entries(finding.numbers)
		.map(([key, value]) => `${key}=${value}`)
		.join(" ");
	const node = finding.path ? `${finding.node} [${finding.path}]` : finding.node;
	const at = finding.location ? ` at ${finding.location.file}:${finding.location.line}` : "";

	return { where: `${node}${at}`, numbers };
}

function findingsText(findings: Finding[]): string {
	if (findings.length === 0) return "none";

	return findings
		.map((finding) => {
			const { where, numbers } = findingParts(finding);

			return `- ${finding.rule}: ${where} ${numbers}\n  ${finding.hint}`;
		})
		.join("\n");
}

/**
 * Full human report of one measurement: metrics, findings, created indexes, plan.
 */
export function measurementText(measurement: Measurement, title: string): string {
	const parts = [
		section(`${title}, EXPLAIN (${measurement.explainOptions.join(", ")})`, metricsTable(measurement)),
		section(`Findings (${measurement.findings.length})`, findingsText(measurement.findings)),
	];

	if (measurement.indexes.length > 0) parts.push(section("Candidate indexes", indexesText(measurement)));

	if (measurement.resultHash) parts.push(section("Result check", measurement.resultHash));

	const hidden = measurement.hiddenPlanLines > 0 ? `\n... ${measurement.hiddenPlanLines} more lines (--full)` : "";

	parts.push(section("Plan", `${measurement.textPlan}${hidden}`));

	if (measurement.genericShape) parts.push(section("EXPLAIN (GENERIC_PLAN) shape", measurement.genericShape));

	return parts.join("\n");
}

function indexesText(measurement: Measurement): string {
	return table(
		["index", "size", "used by plan", "ddl"],
		measurement.indexes.map((index) => [
			index.name,
			bytes(index.sizeBytes),
			index.used ? "yes" : "no",
			truncate(index.ddl, 80),
		]),
	);
}

/**
 * Measurement without the raw JSON plan unless asked, for `--json` output.
 */
export function measurementJson(measurement: Measurement, full: boolean) {
	const { plan, ...rest } = measurement;

	return full ? measurement : rest;
}
