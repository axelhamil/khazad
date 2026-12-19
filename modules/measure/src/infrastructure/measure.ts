import { DatabaseError, describeError, KhazadError, UsageError } from "@packages/kit/errors";
import { type StatementEffect, splitStatements, tokenize, upperWords } from "@packages/kit/sql-text";
import { isObject, type JsonObject, median, num, optNum, str } from "@packages/kit/values";
import { type Capabilities, supports } from "@packages/pg/capabilities";
import type { Row, Session, Tx } from "@packages/pg/connection";
import { assertSafeSql, type MeasuredQuery } from "@packages/pg/guard";
import type { RunSetup } from "@packages/pg/repo-driver";
import type { Progress } from "@packages/tui/progress";
import { costlyChecks, unindexedCheckFindings } from "../domain/foreign-key-checks.ts";
import {
	type CreatedIndex,
	type Measurement,
	type PlanMode,
	type RunMetrics,
	runBuffers,
	warmRuns,
} from "../domain/measurement.ts";
import {
	analyzePlan,
	type Finding,
	indexesUsed,
	indexOnlyScans,
	jitTime,
	triggerTimes,
	visitPlan,
} from "../domain/plan-analysis.ts";
import type { WriteEffects } from "../domain/write-effects.ts";
import { unindexedChecks } from "./foreign-key-checks.ts";
import { switchesToGeneric } from "./plan-choice.ts";
import { withEffects } from "./write-counters.ts";

export interface MeasureInput {
	query: MeasuredQuery;
	params: unknown[];
	setups: RunSetup[];
	indexes: string[];
	analyzeTables: string[];
	runs: number;
	write: boolean;
	mode: PlanMode;
	checkResults: boolean;
	full: boolean;
	progress: Progress;
}

const STATEMENT = "khazad_q";
const CHECK_STATEMENT = "khazad_check";
const TEXT_PLAN_MAX_LINES = 80;
const TABLE_NAME = /^("[^"]+"|[A-Za-z_][\w$]*)(\.("[^"]+"|[A-Za-z_][\w$]*))?$/;

export async function measure(session: Session, input: MeasureInput): Promise<Measurement> {
	return inMeasuredCatalog(session, input, (tx, created) =>
		measureInTransaction(tx, session.capabilities, input, created),
	);
}

export async function plannedShape(session: Session, input: MeasureInput): Promise<string> {
	return inMeasuredCatalog(session, input, async (tx) => {
		const plan = await plannedJson(tx, input.query, input.params, (execute) =>
			withContext("EXPLAIN", () => tx.rows(`EXPLAIN (FORMAT JSON) ${execute}`)),
		);

		return planShape(planOf(plan));
	});
}

export async function inMeasuredCatalog<T>(
	session: Session,
	input: MeasureInput,
	work: (tx: Tx, created: NewIndex[]) => Promise<T>,
): Promise<T> {
	return session.transaction(needsWrites(input) ? "write" : "read", async (tx) =>
		work(tx, await prepareCatalog(tx, input)),
	);
}

function needsWrites(input: MeasureInput): boolean {
	return input.write || input.indexes.length > 0 || changesCatalog(input);
}

type CatalogChanges = Pick<MeasureInput, "setups" | "analyzeTables">;

export function changesCatalog({ setups, analyzeTables: tables }: CatalogChanges): boolean {
	return setups.length > 0 || tables.length > 0;
}

export async function withPreparedCatalog<T>(
	session: Session,
	changes: CatalogChanges,
	work: (tx: Tx) => Promise<T>,
): Promise<T> {
	return session.transaction(changesCatalog(changes) ? "write" : "read", async (tx) => {
		await runSetups(tx, changes.setups);
		await analyzeTables(tx, changes.analyzeTables);
		await endWrites(tx);

		return work(tx);
	});
}

export async function endWrites(tx: Tx): Promise<void> {
	await tx.rows("SET TRANSACTION READ ONLY");
}

async function measureInTransaction(
	tx: Tx,
	capabilities: Capabilities,
	input: MeasureInput,
	created: NewIndex[],
): Promise<Measurement> {
	const execute = await prepareQuery(tx, input.query, input.params);
	const switches =
		input.mode === "generic"
			? await withContext("EXPLAIN (plan choice)", () => switchesToGeneric(tx, execute))
			: undefined;
	const options = explainOptions(capabilities, input.query.effect);
	const runs = await explainRuns(tx, options, execute, input);
	const { representative, findings, ...summary } = summarize(
		runs.map(({ result }) => result),
		runs.map(metricsOf),
	);
	const shownPlan = trimPlan(await explainText(tx, options, execute), input.full);
	const plan = planOf(representative);
	const used = indexesUsed(plan);
	const indexOnly = created.length > 0 ? await indexOnlyCapable(tx, execute) : [];
	const scannedByTriggers = firesTriggers(representative)
		? runs.flatMap(({ effects }) => effects?.scannedIndexes ?? [])
		: [];
	const checks = costlyChecks(await unindexedChecks(tx, representative));
	const returnsRows = input.checkResults && input.query.effect !== "write";

	return {
		mode: input.mode,
		explainOptions: options,
		...summary,
		findings: [...findings, ...unindexedCheckFindings(checks)],
		plan: representative,
		planShape: planShape(plan),
		runShapes: runs.map(({ result }) => planShape(planOf(result))),
		textPlan: shownPlan.text,
		hiddenPlanLines: shownPlan.hidden,
		rowCount: summary.median.rows,
		...changesOf(runs, input),
		unindexedChecks: checks,
		resultHash: returnsRows ? await resultHash(tx, input.query, execute) : undefined,
		genericShape: input.mode === "generic" ? await genericShape(tx, capabilities, input.query) : undefined,
		switchesToGeneric: switches,
		indexes: created.map((index) => createdIndex(index, used, indexOnly, scannedByTriggers)),
		indexesUsed: used,
	};
}

function changesOf([first]: ExplainRun[], { query }: MeasureInput): Pick<Measurement, "changes" | "unseenWrites"> {
	const { changes = [], unseen = [] } = first?.effects ?? {};

	return { changes: query.effect === "write" || changes.length > 0 ? changes : undefined, unseenWrites: unseen };
}

async function prepareCatalog(tx: Tx, input: MeasureInput): Promise<NewIndex[]> {
	if (input.setups.length > 0) input.progress.step("setup");

	await runSetups(tx, input.setups);

	if (input.indexes.length > 0) input.progress.step("building the index");

	const created = await createIndexes(tx, input.indexes);

	await analyzeTables(tx, input.analyzeTables);
	await tx.rows(`SET LOCAL plan_cache_mode = ${input.mode === "generic" ? "force_generic_plan" : "force_custom_plan"}`);

	if (input.query.effect === "write") await checkConstraintsNow(tx, input.setups);

	if (!input.write) await endWrites(tx);

	return created;
}

export async function checkConstraintsNow(tx: Tx, setups: RunSetup[]): Promise<void> {
	if (setups.some(({ sql }) => setsConstraints(sql))) return;

	await withContext("checking the deferred constraints with the statement", () =>
		tx.rows("SET CONSTRAINTS ALL IMMEDIATE"),
	);
}

function setsConstraints(sql: string): boolean {
	return splitStatements(tokenize(sql)).some((statement) => {
		const [first, second] = upperWords(statement);

		return first === "SET" && second === "CONSTRAINTS";
	});
}

function createdIndex(index: NewIndex, used: string[], indexOnly: string[], scanned: number[]): CreatedIndex {
	const { oid, name, ddl, sizeBytes, table, visibleShare } = index;

	return {
		name,
		ddl,
		sizeBytes,
		used: used.includes(name) || scanned.includes(oid),
		table,
		visibleShare,
		indexOnly: indexOnly.includes(name),
	};
}

export const SETUP_SEED = 0.42;

export async function runSetups(tx: Tx, setups: RunSetup[]): Promise<void> {
	if (setups.length > 0) await tx.rows(`SELECT setseed(${SETUP_SEED})`);

	for (const setup of setups) {
		assertSafeSql(setup.sql, setup.label);
		await withContext(setup.label, () => tx.script(setup.sql));
	}
}

async function withContext<T>(label: string, work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof KhazadError) throw error;

		throw new DatabaseError(`${label}: ${describeError(error)}`, { cause: error });
	}
}

type NewIndex = Omit<CreatedIndex, "used" | "indexOnly"> & { oid: number };

export async function createIndexes(tx: Tx, ddls: string[]): Promise<NewIndex[]> {
	const created: NewIndex[] = [];

	for (const ddl of ddls) created.push(...(await createIndex(tx, ddl)));

	return created;
}

async function createIndex(tx: Tx, ddl: string): Promise<NewIndex[]> {
	assertIndexDdl(ddl);

	const before = new Set(await indexOids(tx));

	await withContext(`--index "${ddl}"`, () => tx.script(ddl));

	const added = (await indexOids(tx)).filter((oid) => !before.has(oid));

	return readNewIndexes(tx, added, ddl);
}

async function readNewIndexes(tx: Tx, oids: number[], ddl: string): Promise<NewIndex[]> {
	const rows = await tx.rows(
		`SELECT c.oid::int8::float8 AS oid, c.relname AS name, pg_relation_size(c.oid)::float8 AS size,
		        i.indrelid::regclass::text AS table_name,
		        CASE WHEN t.relpages = 0 THEN 1 ELSE t.relallvisible::float8 / t.relpages END AS visible_share
		 FROM pg_class c
		 JOIN pg_index i ON i.indexrelid = c.oid
		 JOIN pg_class t ON t.oid = i.indrelid
		 WHERE c.oid = ANY('{${oids.join(",")}}'::oid[])
		 ORDER BY c.relname`,
	);

	return rows.map((row) => ({
		oid: num(row, "oid"),
		name: str(row, "name"),
		ddl,
		sizeBytes: num(row, "size"),
		table: str(row, "table_name"),
		visibleShare: num(row, "visible_share"),
	}));
}

function assertIndexDdl(ddl: string): void {
	const statements = assertSafeSql(ddl, `--index "${ddl}"`);
	const words = statements[0]?.filter((token) => token.kind === "word").map((token) => token.text.toUpperCase()) ?? [];
	const isCreateIndex =
		words[0] === "CREATE" && (words[1] === "INDEX" || (words[1] === "UNIQUE" && words[2] === "INDEX"));

	if (statements.length !== 1 || !isCreateIndex)
		throw new UsageError(`--index expects exactly one CREATE [UNIQUE] INDEX statement (got "${ddl}").`);
}

async function indexOids(tx: Tx): Promise<number[]> {
	const rows = await tx.rows("SELECT indexrelid::int8::float8 AS oid FROM pg_index");

	return rows.map((row) => num(row, "oid"));
}

export async function analyzeTables(tx: Tx, tables: string[]): Promise<void> {
	for (const table of tables) {
		if (!TABLE_NAME.test(table))
			throw new UsageError(`--analyze expects table names like orders or app.orders (got "${table}").`);

		await withContext(`--analyze ${table}`, () => tx.rows(`ANALYZE ${table}`));
	}
}

async function prepareQuery(tx: Tx, query: MeasuredQuery, params: unknown[]): Promise<string> {
	if (params.length !== query.paramCount)
		throw new UsageError(
			`the query uses ${query.paramCount} parameter(s) ($1..$${query.paramCount}) but --params has ${params.length} value(s).`,
		);

	await withContext("PREPARE", () => tx.command(`PREPARE ${STATEMENT} AS ${query.text}`));

	const literals = await quoteParams(tx, params);

	return literals.length === 0 ? `EXECUTE ${STATEMENT}` : `EXECUTE ${STATEMENT}(${literals.join(", ")})`;
}

export async function verbosePlan(tx: Tx, query: MeasuredQuery, params: unknown[]): Promise<JsonObject> {
	await tx.rows("SET LOCAL plan_cache_mode = force_custom_plan");

	return plannedJson(tx, query, params, (execute) =>
		withContext("EXPLAIN (VERBOSE)", () => tx.rows(`EXPLAIN (VERBOSE, FORMAT JSON) ${execute}`)),
	);
}

export async function plannedJson(
	tx: Tx,
	query: MeasuredQuery,
	params: unknown[],
	explain: (execute: string) => Promise<Row[]>,
): Promise<JsonObject> {
	return withPrepared(tx, query, params, async (execute) => jsonPlanOf(await explain(execute)));
}

export async function withPrepared<T>(
	tx: Tx,
	query: MeasuredQuery,
	params: unknown[],
	work: (execute: string) => Promise<T>,
): Promise<T> {
	const execute = await prepareQuery(tx, query, params);

	return deallocating(tx, STATEMENT, () => work(execute));
}

export async function deallocating<T>(tx: Tx, statement: string, work: () => Promise<T>): Promise<T> {
	const deallocate = () => tx.rows(`DEALLOCATE ${statement}`);

	try {
		const result = await work();

		await deallocate();

		return result;
	} catch (error) {
		await deallocate().catch(() => undefined);

		throw error;
	}
}

async function quoteParams(tx: Tx, params: unknown[]): Promise<string[]> {
	const literals: string[] = [];

	for (const param of params) {
		const text = paramText(param);

		if (text === undefined) {
			literals.push("NULL");
			continue;
		}

		const [row] = await tx.rows("SELECT quote_literal($1::text) AS literal", [text]);

		literals.push(row ? str(row, "literal") : "NULL");
	}

	return literals;
}

function paramText(param: unknown): string | undefined {
	if (param === null || param === undefined) return undefined;

	if (Array.isArray(param)) return arrayLiteral(param);

	if (param instanceof Date) return param.toISOString();

	if (typeof param === "object") return JSON.stringify(param);

	return String(param);
}

function arrayLiteral(values: unknown[]): string {
	const items = values.map((value) => {
		if (Array.isArray(value)) return arrayLiteral(value);

		const text = paramText(value);

		return text === undefined ? "NULL" : `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
	});

	return `{${items.join(",")}}`;
}

function explainOptions(capabilities: Capabilities, effect: StatementEffect): string[] {
	const options = ["ANALYZE", "BUFFERS", "SETTINGS"];

	if (supports(capabilities, "SERIALIZE") && effect !== "write") options.push("SERIALIZE");

	if (supports(capabilities, "MEMORY")) options.push("MEMORY");

	if (supports(capabilities, "IO")) options.push("IO");

	if (effect !== "read" && supports(capabilities, "WAL")) options.push("WAL");

	return options;
}

interface ExplainRun {
	result: JsonObject;
	effects: WriteEffects | undefined;
}

async function explainRuns(tx: Tx, options: string[], execute: string, input: MeasureInput): Promise<ExplainRun[]> {
	const results: ExplainRun[] = [];
	const { runs, progress } = input;
	const statement = `EXPLAIN (${options.join(", ")}, FORMAT JSON) ${execute}`;

	for (let run = 0; run < runs; run += 1) {
		progress.step(run === 0 ? "first run" : `warm run ${run}/${runs - 1}`, { done: run, total: runs });

		results.push(
			input.write
				? await writeRun(tx, statement)
				: { result: jsonPlanOf(await isolatedRun(tx, statement)), effects: undefined },
		);
	}

	return results;
}

async function writeRun(tx: Tx, statement: string): Promise<ExplainRun> {
	return inSavepoint(tx, "khazad_run", async () => {
		const { result, effects } = await withEffects(tx, () => withContext("EXPLAIN", () => tx.rows(statement)));

		return { result: jsonPlanOf(result), effects };
	});
}

export async function isolatedRun(tx: Tx, text: string, label = "EXPLAIN"): Promise<Row[]> {
	return inSavepoint(tx, "khazad_run", () => withContext(label, () => tx.rows(text)));
}

export async function inSavepoint<T>(tx: Tx, name: string, work: () => Promise<T>): Promise<T> {
	await tx.rows(`SAVEPOINT ${name}`);

	try {
		const result = await work();

		await releaseSavepoint(tx, name);

		return result;
	} catch (error) {
		await releaseSavepoint(tx, name).catch(() => undefined);

		throw error;
	}
}

async function releaseSavepoint(tx: Tx, name: string): Promise<void> {
	await tx.rows(`ROLLBACK TO SAVEPOINT ${name}`);
	await tx.rows(`RELEASE SAVEPOINT ${name}`);
}

async function indexOnlyCapable(tx: Tx, execute: string): Promise<string[]> {
	return inSavepoint(tx, "khazad_index_only", async () => {
		for (const scan of ["seqscan", "bitmapscan"]) await tx.rows(`SET LOCAL enable_${scan} = off`);

		const rows = await withContext("EXPLAIN (index only)", () => tx.rows(`EXPLAIN (FORMAT JSON) ${execute}`));

		return indexOnlyScans(planOf(jsonPlanOf(rows)));
	});
}

export function jsonPlanOf(rows: Row[]): JsonObject {
	const value = rows[0]?.["QUERY PLAN"];
	const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
	const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed;

	if (!isObject(first)) throw new KhazadError("unexpected EXPLAIN output: no JSON plan returned.");

	return first;
}

function textPlanOf(rows: Row[]): string {
	return rows.map((row) => str(row, "QUERY PLAN")).join("\n");
}

async function explainText(tx: Tx, options: string[], execute: string): Promise<string> {
	const rows = await isolatedRun(tx, `EXPLAIN (${options.join(", ")}) ${execute}`);

	return textPlanOf(rows);
}

interface Summary {
	cold: RunMetrics;
	median: RunMetrics;
	runs: RunMetrics[];
	representative: JsonObject;
	findings: Finding[];
}

function summarize(results: JsonObject[], runs: RunMetrics[]): Summary {
	const warmResults = warmRuns(results);
	const medianMetrics = medianOf(warmRuns(runs));
	const representative = closestTo(warmResults, medianMetrics.executionMs);
	const [cold] = runs;

	if (!cold || !representative) throw new KhazadError("no EXPLAIN run completed.");

	const findings = analyzePlan(planOf(representative), {
		executionMs: medianMetrics.executionMs,
		planningMs: medianMetrics.planningMs,
		warmSharedHit: medianMetrics.sharedHit,
		warmSharedRead: medianMetrics.sharedRead,
		jitMs: medianMetrics.jitMs,
		serializeMs: medianMetrics.serializeMs,
		triggers: triggerTimes(representative),
	});

	return { cold, median: medianMetrics, runs, representative, findings };
}

function closestTo(results: JsonObject[], executionMs: number): JsonObject | undefined {
	return [...results].sort(
		(a, b) => Math.abs(num(a, "Execution Time") - executionMs) - Math.abs(num(b, "Execution Time") - executionMs),
	)[0];
}

export function planOf(result: JsonObject): JsonObject {
	return isObject(result.Plan) ? result.Plan : {};
}

function firesTriggers(result: JsonObject): boolean {
	return triggerTimes(result).some(({ calls }) => calls > 0);
}

function triggerBuffers(result: JsonObject, effects: WriteEffects): number {
	if (!firesTriggers(result)) return 0;

	const plan = planOf(result);
	const planned = runBuffers({
		sharedHit: num(plan, "Shared Hit Blocks"),
		sharedRead: num(plan, "Shared Read Blocks"),
	});

	return Math.max(0, effects.blocks - planned);
}

function metricsOf({ result, effects }: ExplainRun): RunMetrics {
	const plan = planOf(result);
	const serialization = isObject(result.Serialization) ? result.Serialization : undefined;

	return {
		executionMs: num(result, "Execution Time"),
		planningMs: num(result, "Planning Time"),
		sharedHit: num(plan, "Shared Hit Blocks"),
		sharedRead: num(plan, "Shared Read Blocks"),
		sharedDirtied: num(plan, "Shared Dirtied Blocks"),
		sharedWritten: num(plan, "Shared Written Blocks"),
		tempRead: num(plan, "Temp Read Blocks"),
		tempWritten: num(plan, "Temp Written Blocks"),
		jitMs: jitTime(result),
		serializeMs: serialization ? optNum(serialization, "Time") : undefined,
		serializeKb: serialization ? optNum(serialization, "Output Volume") : undefined,
		triggerBuffers: effects ? triggerBuffers(result, effects) : undefined,
		walRecords: optNum(plan, "WAL Records"),
		walBytes: optNum(plan, "WAL Bytes"),
		walFpi: optNum(plan, "WAL FPI"),
		rows: num(plan, "Actual Rows") * Math.max(num(plan, "Actual Loops"), 1),
	};
}

function medianOf(runs: RunMetrics[]): RunMetrics {
	const pick = (key: keyof RunMetrics) => median(runs.map((run) => run[key]).filter((value) => value !== undefined));
	const optional = (key: keyof RunMetrics) => (runs.some((run) => run[key] !== undefined) ? pick(key) : undefined);
	const wal = medianWal(runs);

	return {
		executionMs: pick("executionMs"),
		planningMs: pick("planningMs"),
		sharedHit: pick("sharedHit"),
		sharedRead: pick("sharedRead"),
		sharedDirtied: pick("sharedDirtied"),
		sharedWritten: pick("sharedWritten"),
		tempRead: pick("tempRead"),
		tempWritten: pick("tempWritten"),
		jitMs: optional("jitMs"),
		serializeMs: optional("serializeMs"),
		serializeKb: optional("serializeKb"),
		triggerBuffers: optional("triggerBuffers"),
		...wal,
		rows: pick("rows"),
	};
}

function medianWal(runs: RunMetrics[]): Pick<RunMetrics, "walRecords" | "walBytes" | "walFpi"> {
	const logged = runs.filter((run) => run.walRecords !== undefined);

	if (logged.length === 0) return {};

	const withoutPageImages = logged.filter((run) => run.walFpi === 0);
	const kept = withoutPageImages.length > 0 ? withoutPageImages : logged;

	return {
		walRecords: median(kept.map((run) => run.walRecords ?? 0)),
		walBytes: median(kept.map((run) => run.walBytes ?? 0)),
		walFpi: median(kept.map((run) => run.walFpi ?? 0)),
	};
}

function planShape(plan: JsonObject): string {
	return visitPlan(plan)
		.map((visited) => `${visited.path}:${visited.label}`)
		.join(" | ");
}

function trimPlan(text: string, full: boolean): { text: string; hidden: number } {
	const lines = text.split("\n");

	if (full || lines.length <= TEXT_PLAN_MAX_LINES) return { text, hidden: 0 };

	return {
		text: lines.slice(0, TEXT_PLAN_MAX_LINES).join("\n"),
		hidden: lines.length - TEXT_PLAN_MAX_LINES,
	};
}

async function resultHash(tx: Tx, query: MeasuredQuery, execute: string): Promise<string> {
	await tx.command(
		`PREPARE ${CHECK_STATEMENT} AS SELECT pg_catalog.count(*)::float8 AS n, pg_catalog.md5(coalesce(pg_catalog.string_agg((t.*)::text, E'\\n' ORDER BY (t.*)::text), '')) AS h FROM (${query.text}) t`,
	);

	const rows = await tx.rows(execute.replace(STATEMENT, CHECK_STATEMENT));
	const [row] = rows;

	return row ? `${num(row, "n")} rows, md5 ${str(row, "h")}` : "";
}

async function genericShape(tx: Tx, capabilities: Capabilities, query: MeasuredQuery): Promise<string | undefined> {
	if (!supports(capabilities, "GENERIC_PLAN") || query.paramCount === 0) return undefined;

	return textPlanOf(await tx.rows(`EXPLAIN (GENERIC_PLAN) ${query.text}`));
}
