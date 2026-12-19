import { sqlstateOf, UsageError } from "@packages/kit/errors";
import { compareText, type JsonObject, optStr, str } from "@packages/kit/values";
import { readExtensions, readSettings } from "@packages/pg/catalog";
import type { Session, Tx } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import { findPostgresImages } from "@packages/pg/repo-images";
import type { EmittedQueryEnvironment } from "../application/ports/emitted-query-source.port.ts";
import { type DossierFinding, genericWorse, nPlusOne, type ScenarioRun } from "../domain/dossier-rules.ts";
import { type PlanMode, runBuffers, warmRuns } from "../domain/measurement.ts";
import { compareFindings, type SourceLocation, tableFindings } from "../domain/plan-analysis.ts";
import {
	type IndexRow,
	mergeRelations,
	readIndexes,
	readStatistics,
	readTables,
	type TableRow,
	type TableStatistics,
} from "../infrastructure/investigate-facts.ts";
import { changesCatalog, measure, verbosePlan, withPreparedCatalog } from "../infrastructure/measure.ts";
import { givenScenario, type Scenario, statisticalScenarios } from "../infrastructure/param-mapping.ts";
import { refusedText, runnableScenarios } from "./derived-scenarios.ts";
import { type MeasureSettings, stamped } from "./query-input.ts";

const UNDEFINED_OBJECT_SQLSTATES = new Set(["42P01", "42703", "42883", "42704"]);
const INVESTIGATE_SETTINGS = [
	"work_mem",
	"random_page_cost",
	"effective_cache_size",
	"jit",
	"max_parallel_workers_per_gather",
	"plan_cache_mode",
];

export interface EnvironmentFacts {
	server: { version: string; major: number; explainOptions: string[] };
	images: { file: string; image: string; mismatch: boolean }[];
	settings: { name: string; value: string; source: string }[];
	extensions: { name: string; version: string }[];
	drizzle: EmittedQueryEnvironment | undefined;
}

interface Spread {
	cold: number;
	median: number;
	min: number;
	max: number;
}

export interface ScenarioMeasurement {
	scenario: string;
	mode: PlanMode;
	runs: number;
	buffers: Spread;
	sharedReadMedian: number;
	tempMedian: number;
	executionMs: Spread;
	planningMsMedian: number;
	rows: number;
	planShape: string;
	indexesUsed: string[];
	textPlan: string;
	hiddenPlanLines: number;
}

export interface InvestigatedStatement {
	position: number;
	calls: number;
	query: string;
	paramSource: string;
	scenarios: Scenario[];
	tables: TableRow[];
	indexes: (IndexRow & { usedBy: string[] })[];
	statistics: TableStatistics;
	measurements: ScenarioMeasurement[];
	findings: DossierFinding[];
	location?: SourceLocation;
}

export interface Dossier {
	environment: EnvironmentFacts;
	statements: InvestigatedStatement[];
}

export interface StatementSource {
	query: MeasuredQuery;
	params: unknown[] | undefined;
	paramSource: string;
	calls: number;
	location?: SourceLocation;
}

export async function environmentFacts(
	session: Session,
	repo: string | undefined,
	drizzle: EnvironmentFacts["drizzle"],
): Promise<EnvironmentFacts> {
	const capabilities = session.capabilities;
	const images = repo ? findPostgresImages(repo) : [];
	const catalog = await session.transaction("read", async (tx) => ({
		settings: await readSettings(tx, INVESTIGATE_SETTINGS),
		extensions: await readExtensions(tx),
	}));

	return {
		server: {
			version: capabilities.version,
			major: capabilities.major,
			explainOptions: capabilities.explainOptions,
		},
		images: images
			.map((image) => ({
				file: image.file,
				image: `${image.image}:${image.tag}`,
				mismatch: image.major !== undefined && image.major !== capabilities.major,
			}))
			.sort((a, b) => compareText(a.file, b.file) || compareText(a.image, b.image)),
		settings: catalog.settings.map((row) => ({
			name: str(row, "name"),
			value: str(row, "value"),
			source: str(row, "source"),
		})),
		extensions: catalog.extensions
			.filter((row) => optStr(row, "installed") !== undefined)
			.map((row) => ({ name: str(row, "name"), version: str(row, "installed") })),
		drizzle,
	};
}

interface CatalogFacts {
	scenarios: Scenario[];
	tables: TableRow[];
	indexes: IndexRow[];
	statistics: TableStatistics;
}

export async function investigateStatement(
	session: Session,
	settings: MeasureSettings,
	source: StatementSource,
	position: number,
): Promise<InvestigatedStatement> {
	const facts = await catalogFacts(session, settings, source);
	const { scenarios, refused } = await runnableScenarios(session, settings, source.query, facts.scenarios);
	const measured = await measureScenarios(session, settings, source.query, scenarios);

	return {
		position,
		calls: source.calls,
		query: source.query.text.replace(/\s+/g, " ").trim(),
		paramSource:
			refused.length === 0
				? source.paramSource
				: `${source.paramSource}; left out, the write fails on ${refusedText(refused)}`,
		scenarios,
		tables: facts.tables,
		indexes: facts.indexes.map((index) => ({ ...index, usedBy: usedBy(index.name, measured) })),
		statistics: facts.statistics,
		measurements: measured.map(scenarioMeasurement),
		findings: findings(source, facts.tables, measured, position),
		location: source.location,
	};
}

async function catalogFacts(
	session: Session,
	settings: MeasureSettings,
	source: StatementSource,
): Promise<CatalogFacts> {
	const committed = changesCatalog(settings) ? await committedTables(session, source) : [];

	return withPreparedCatalog(session, settings, async (tx) => {
		const { scenarios, relations, columns } = await plannedRelations(tx, source);
		const tables = withCommittedFacts(await readTables(tx, relations), committed);

		return {
			scenarios,
			tables,
			indexes: await readIndexes(tx, tables),
			statistics: await readStatistics(tx, tables, columns),
		};
	});
}

async function plannedRelations(tx: Tx, source: StatementSource) {
	const scenarios = source.params
		? [givenScenario(source.params)]
		: await statisticalScenarios(tx, source.query.text, source.query.paramCount);
	const plans: JsonObject[] = [];

	for (const scenario of scenarios) plans.push(await verbosePlan(tx, source.query, scenario.params));

	return { scenarios, ...mergeRelations(plans) };
}

async function committedTables(session: Session, source: StatementSource): Promise<TableRow[]> {
	try {
		return await session.transaction("read", async (tx) =>
			readTables(tx, (await plannedRelations(tx, source)).relations),
		);
	} catch (error) {
		if (createdBySetups(error)) return [];

		throw error;
	}
}

function createdBySetups(error: unknown): boolean {
	if (error instanceof UsageError) return true;

	const sqlstate = sqlstateOf(error);

	return sqlstate !== undefined && UNDEFINED_OBJECT_SQLSTATES.has(sqlstate);
}

function withCommittedFacts(tables: TableRow[], committed: TableRow[]): TableRow[] {
	return tables.map((table) => committed.find((row) => row.oid === table.oid) ?? table);
}

async function measureScenarios(
	session: Session,
	settings: MeasureSettings,
	query: MeasuredQuery,
	scenarios: Scenario[],
): Promise<ScenarioRun[]> {
	const modes: PlanMode[] = query.paramCount === 0 ? ["custom"] : ["custom", "generic"];
	const measured: ScenarioRun[] = [];

	for (const { name, params } of scenarios)
		for (const mode of modes) {
			const progress = settings.progress.within(`${name} ${mode}`);
			const measurement = await measure(session, { ...settings, query, params, mode, progress });

			measured.push({ scenario: name, mode, measurement });
		}

	return measured;
}

function usedBy(index: string, measured: ScenarioRun[]): string[] {
	return measured
		.filter((item) => item.measurement.indexesUsed.includes(index))
		.map((item) => `${item.scenario} ${item.mode}`);
}

function scenarioMeasurement(item: ScenarioRun): ScenarioMeasurement {
	const { measurement } = item;
	const warm = warmRuns(measurement.runs);
	const warmBuffers = warm.map(runBuffers);
	const warmTimes = warm.map((run) => run.executionMs);

	return {
		scenario: item.scenario,
		mode: item.mode,
		runs: measurement.runs.length,
		buffers: {
			cold: runBuffers(measurement.cold),
			median: runBuffers(measurement.median),
			min: Math.min(...warmBuffers),
			max: Math.max(...warmBuffers),
		},
		sharedReadMedian: measurement.median.sharedRead,
		tempMedian: measurement.median.tempRead + measurement.median.tempWritten,
		executionMs: {
			cold: measurement.cold.executionMs,
			median: measurement.median.executionMs,
			min: Math.min(...warmTimes),
			max: Math.max(...warmTimes),
		},
		planningMsMedian: measurement.median.planningMs,
		rows: measurement.rowCount,
		planShape: measurement.planShape,
		indexesUsed: [...measurement.indexesUsed].sort(compareText),
		textPlan: measurement.textPlan,
		hiddenPlanLines: measurement.hiddenPlanLines,
	};
}

function findings(
	source: StatementSource,
	tables: TableRow[],
	measured: ScenarioRun[],
	position: number,
): DossierFinding[] {
	const fromPlans = measured.flatMap((item) =>
		item.measurement.findings.map((finding) => ({ ...finding, scenario: `${item.scenario} ${item.mode}` })),
	);
	const fromTables = tableFindings(tables).map((finding) => ({ ...finding, scenario: "all" }));
	const all = [...fromPlans, ...genericWorse(measured), ...fromTables, ...nPlusOne(source.calls, position)];

	return stamped(all, source.query.text, source.location).sort(
		(a, b) => compareFindings(a, b) || compareText(a.scenario, b.scenario),
	);
}
