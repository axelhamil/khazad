import { sqlstateOf, UsageError } from "@packages/kit/errors";
import { compareText, type JsonObject, optStr, str } from "@packages/kit/values";
import { readExtensions, readSettings } from "@packages/pg/catalog";
import type { Session, Tx } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import { findPostgresImages } from "@packages/pg/repo-images";
import { type DossierFinding, genericWorse, nPlusOne, type ScenarioRun } from "../domain/dossier-rules.ts";
import { runBuffers, warmRuns } from "../domain/measurement.ts";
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
import { analyzeTables, type MeasureInput, measure, runSetups, verbosePlan } from "../infrastructure/measure.ts";
import { type Scenario, statisticalScenarios } from "../infrastructure/param-mapping.ts";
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

/** Section 1 of the dossier. */
export interface EnvironmentFacts {
	server: { version: string; major: number; explainOptions: string[] };
	images: { file: string; image: string; mismatch: boolean }[];
	settings: { name: string; value: string; source: string }[];
	extensions: { name: string; version: string }[];
	drizzle: { orm: string; kit: string; driver: string; migrator: string } | undefined;
}

interface Spread {
	cold: number;
	median: number;
	min: number;
	max: number;
}

/** One measured scenario as the dossier prints it: buffer and time spreads over the runs. */
export interface ScenarioMeasurement {
	scenario: string;
	mode: "custom" | "generic";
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
}

/** Everything the dossier says about one statement. */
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

/** The investigate result: environment, then one entry per statement. */
export interface Dossier {
	environment: EnvironmentFacts;
	statements: InvestigatedStatement[];
}

/** A statement to investigate: the guarded query, its params (undefined: from pg_stats), their origin, its call count. */
export interface StatementSource {
	query: MeasuredQuery;
	params: unknown[] | undefined;
	paramSource: string;
	calls: number;
	location?: SourceLocation;
}

/**
 * Section 1 of the dossier: server version and EXPLAIN options, the compose images of the repo (and
 * whether their major matches), the planner settings, the installed extensions, the Drizzle stack.
 */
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

/**
 * One statement of the dossier: scenarios, catalog facts and plans read in one transaction (after the
 * setups and --analyze), then each scenario measured (custom, and generic when the query has `$n`),
 * then the findings of plans, tables and the dossier rules, sorted.
 */
export async function investigateStatement(
	session: Session,
	settings: MeasureSettings,
	source: StatementSource,
	position: number,
): Promise<InvestigatedStatement> {
	const facts = await catalogFacts(session, settings, source);
	const measured = await measureScenarios(session, settings, source.query, facts.scenarios);

	return {
		position,
		calls: source.calls,
		query: source.query.text.replace(/\s+/g, " ").trim(),
		paramSource: source.paramSource,
		scenarios: facts.scenarios,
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
	const setups = settings.setups;
	const analyze = settings.analyzeTables;
	const changesCatalog = setups.length > 0 || analyze.length > 0;
	const committed = changesCatalog ? await committedTables(session, source) : [];

	return session.transaction(changesCatalog ? "write" : "read", async (tx) => {
		await runSetups(tx, setups);
		await analyzeTables(tx, analyze);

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
	const scenarios: Scenario[] = source.params
		? [{ name: "given", params: source.params, values: [] }]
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
	const measured: ScenarioRun[] = [];

	for (const scenario of scenarios) {
		const custom: MeasureInput = {
			...settings,
			query,
			params: scenario.params,
			mode: "custom",
			progress: settings.progress.within(`${scenario.name} custom`),
		};

		measured.push({ scenario: scenario.name, mode: "custom", measurement: await measure(session, custom) });

		if (query.paramCount === 0) continue;

		const generic: MeasureInput = {
			...settings,
			query,
			params: scenario.params,
			mode: "generic",
			progress: settings.progress.within(`${scenario.name} generic`),
		};

		measured.push({ scenario: scenario.name, mode: "generic", measurement: await measure(session, generic) });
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
