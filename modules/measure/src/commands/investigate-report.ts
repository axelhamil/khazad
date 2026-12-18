import { age, bytes, int, ms, pct } from "@packages/kit/format";
import type { Ui } from "@packages/tui/ui";
import type { DossierFinding } from "../domain/dossier-rules.ts";
import type { IndexRow, TableRow, TableStatistics } from "../infrastructure/investigate-facts.ts";
import type { Scenario } from "../infrastructure/param-mapping.ts";
import type {
	Dossier,
	EnvironmentFacts,
	InvestigatedStatement,
	ScenarioMeasurement,
} from "../services/investigation.ts";
import { findingItem } from "./report.ts";

/**
 * Text of an investigation dossier: fixed sections in a fixed order, fixed number formats, so the same
 * repo and data give the same text except the timing fields. `grouped` adds the statements summary (--run).
 */
export function investigationText(dossier: Dossier, grouped: boolean, ui: Ui): string {
	const many = dossier.statements.length > 1;
	const parts = [ui.section("1. Environment", environmentText(dossier.environment, ui))];

	for (const statement of dossier.statements) parts.push(...statementSections(statement, many, ui));

	if (grouped) parts.push(ui.section("9. Statements (drizzle --run)", groupsText(dossier.statements, ui)));

	return parts.join("\n").replace(/^\n/, "");
}

function environmentText(environment: EnvironmentFacts, ui: Ui): string {
	const images =
		environment.images.length === 0
			? "none found"
			: environment.images
					.map((image) => `${image.file}: ${image.image}${image.mismatch ? " MISMATCH with the server" : ""}`)
					.join("\n");
	const extensions =
		environment.extensions.map((extension) => `${extension.name} ${extension.version}`).join(", ") || "none";
	const lines = [
		`PostgreSQL ${environment.server.version} (major ${environment.server.major})`,
		`EXPLAIN options: ${environment.server.explainOptions.join(", ") || "none beyond ANALYZE, BUFFERS, SETTINGS"}`,
		`images: ${images}`,
		ui.table(
			["setting", "value", "source"],
			environment.settings.map((setting) => [setting.name, setting.value, setting.source]),
		),
		`extensions installed: ${extensions}`,
	];

	if (environment.drizzle)
		lines.push(
			`drizzle-orm ${environment.drizzle.orm}, drizzle-kit ${environment.drizzle.kit}, ${environment.drizzle.driver}, migrator: ${environment.drizzle.migrator}`,
		);

	return lines.join("\n");
}

function statementSections(statement: InvestigatedStatement, many: boolean, ui: Ui): string[] {
	const suffix = many ? ` [statement ${statement.position}]` : "";

	return [
		ui.section(`2. Query${suffix}`, queryText(statement)),
		ui.section(`3. Parameters${suffix}`, scenariosText(statement.scenarios)),
		ui.section(`4. Tables${suffix}`, tablesText(statement.tables, ui)),
		ui.section(`5. Indexes${suffix}`, indexesText(statement.indexes, ui)),
		ui.section(`6. Column statistics${suffix}`, statisticsText(statement.statistics, ui)),
		ui.section(`7. Measurements${suffix}`, measurementsText(statement.measurements, ui)),
		ui.section(`8. Findings (${statement.findings.length})${suffix}`, findingsText(statement.findings, ui)),
	];
}

function queryText(statement: InvestigatedStatement): string {
	const site = statement.location ? `\ncall site: ${statement.location.file}:${statement.location.line}` : "";

	return `${statement.query}\nparams from: ${statement.paramSource}${site}`;
}

function scenariosText(scenarios: Scenario[]): string {
	return scenarios
		.map((scenario) => {
			const head = `${scenario.name}: ${JSON.stringify(scenario.params)}`;
			const rules = scenario.values.map(
				(value) =>
					`  ${[`$${value.param}`, value.column].filter(Boolean).join(" ")} (${value.type}) ${value.operator}: ${JSON.stringify(value.value)} from ${value.rule}`,
			);

			return [head, ...rules].join("\n");
		})
		.join("\n");
}

function tablesText(tables: TableRow[], ui: Ui): string {
	if (tables.length === 0) return "none";

	return ui.table(
		["table", "rows", "pages", "size", "analyzed", "autoanalyzed", "stale", "writes/h", "hot upd", "small"],
		tables.map((row) => [
			row.name,
			int(row.rows),
			int(row.pages),
			bytes(row.totalBytes),
			ago(row.analyzeAge),
			ago(row.autoanalyzeAge),
			row.stale
				? row.hasStats
					? `yes (${int(row.modifiedSinceAnalyze)} mod, ${int(row.pages)} -> ${int(row.currentPages)} pages, ${int(row.liveRows)} live${row.vacuumedSinceAnalyze ? ", vacuumed" : ""})`
					: "yes (no stats)"
				: "no",
			row.writesPerHour === undefined ? "-" : int(row.writesPerHour),
			pct(row.hotRatio),
			row.small ? "yes (seed needed)" : "no",
		]),
	);
}

function ago(seconds: number | undefined): string {
	return seconds === undefined ? "never" : `${age(seconds)} ago`;
}

function indexesText(indexes: InvestigatedStatement["indexes"], ui: Ui): string {
	if (indexes.length === 0) return "none";

	return ui.table(
		["index", "table", "columns", "predicate", "flags", "size", "idx_scan", "redundant (covered by)", "used by"],
		indexes.map((index) => [
			index.name,
			index.table,
			`${index.method} (${index.columns.join(", ")})`,
			index.predicate ?? "-",
			indexFlags(index),
			bytes(index.sizeBytes),
			int(index.idxScan),
			index.coveredBy.join(", ") || "no",
			index.usedBy.join(", ") || "no",
		]),
	);
}

function indexFlags(index: IndexRow): string {
	const flags = [index.primary ? "pk" : "", index.unique ? "unique" : "", index.valid ? "" : "INVALID"];

	return flags.filter((flag) => flag !== "").join(" ") || "-";
}

function statisticsText(statistics: TableStatistics, ui: Ui): string {
	const columns =
		statistics.columns.length === 0
			? "no pg_stats for the plan columns (ANALYZE first)"
			: ui.table(
					["table", "column", "null_frac", "n_distinct", "correlation", "top 3 most common (freq)"],
					statistics.columns.map((column) => [
						column.table,
						column.column,
						fixed(column.nullFrac),
						distinct(column.nDistinct),
						fixed(column.correlation),
						column.mostCommon.map((item) => `${item.value} (${pct(item.freq)})`).join(", ") || "-",
					]),
				);
	const extended = statistics.extended.map((item) => `- ${item.table}: ${item.definition}`).join("\n") || "none";

	return `${columns}\nextended statistics:\n${extended}`;
}

function fixed(value: number | undefined): string {
	return value === undefined ? "-" : value.toFixed(3);
}

function distinct(value: number | undefined): string {
	if (value === undefined) return "-";

	return value < 0 ? `${(-value * 100).toFixed(1)} % of rows` : int(value);
}

function measurementsText(measurements: ScenarioMeasurement[], ui: Ui): string {
	const summary = ui.table(
		[
			"scenario",
			"plan",
			"buffers cold",
			"buffers median",
			"buffers min..max",
			"read median",
			"temp",
			"exec median",
			"exec min..max",
			"planning",
			"rows",
			"indexes used",
		],
		measurements.map((item) => [
			item.scenario,
			item.mode,
			int(item.buffers.cold),
			int(item.buffers.median),
			`${int(item.buffers.min)}..${int(item.buffers.max)}`,
			int(item.sharedReadMedian),
			int(item.tempMedian),
			ms(item.executionMs.median),
			`${ms(item.executionMs.min)}..${ms(item.executionMs.max)}`,
			ms(item.planningMsMedian),
			int(item.rows),
			item.indexesUsed.join(", ") || "none",
		]),
	);
	const plans = measurements
		.filter((item) => item.mode === "custom" || shapeDiffers(item, measurements))
		.map((item) => `plan ${item.scenario} ${item.mode}:\n${ui.plan(item.textPlan)}`);

	return [`warm runs exclude run 1 (cold); ${measurements[0]?.runs ?? 0} runs each`, summary, ...plans].join("\n");
}

function shapeDiffers(generic: ScenarioMeasurement, measurements: ScenarioMeasurement[]): boolean {
	const custom = measurements.find((item) => item.scenario === generic.scenario && item.mode === "custom");

	return custom !== undefined && custom.planShape !== generic.planShape;
}

function findingsText(findings: DossierFinding[], ui: Ui): string {
	if (findings.length === 0) return "none";

	return ui.findings(
		findings.map((finding) =>
			findingItem(finding, finding.scenario, ` cost=${ms(finding.costMs)} buffers=${int(finding.buffers)}`),
		),
	);
}

function groupsText(statements: InvestigatedStatement[], ui: Ui): string {
	return ui.table(
		["#", "calls", "sql"],
		statements.map((statement) => [String(statement.position), `${statement.calls}x`, statement.query]),
	);
}
