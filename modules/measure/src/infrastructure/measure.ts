import { DatabaseError, describeError, KhazadError, UsageError } from "@packages/kit/errors";
import { isObject, type JsonObject, median, num, optNum, str } from "@packages/kit/values";
import { type Capabilities, supports } from "@packages/pg/capabilities";
import type { Session, Tx } from "@packages/pg/connection";
import { assertSafeSql, type MeasuredQuery } from "@packages/pg/guard";
import type { Progress } from "@packages/tui/progress";
import {
	type CreatedIndex,
	type Measurement,
	type PlanMode,
	type RunMetrics,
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

export interface SetupScript {
	label: string;
	sql: string;
}

export interface MeasureInput {
	query: MeasuredQuery;
	params: unknown[];
	setups: SetupScript[];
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

/**
 * Runs the full measurement of one query in one transaction that is always rolled back:
 * setup scripts, candidate indexes, ANALYZE, then N EXPLAIN ANALYZE runs of a prepared statement
 * (custom or generic plan), one TEXT run for display, findings on the median run.
 * Contract: nothing persists; each run is isolated by a savepoint so DML runs see the same state.
 */
export async function measure(session: Session, input: MeasureInput): Promise<Measurement> {
	if (input.runs < 1) throw new UsageError("--runs must be at least 1.");

	if (input.checkResults && input.query.writes)
		throw new UsageError("--check-results compares rows of a read query: it cannot wrap a writing statement.");

	const mode = needsWrites(input) ? "write" : "read";

	return session.transaction(mode, (tx) => measureInTransaction(tx, session.capabilities, input));
}

function needsWrites(input: MeasureInput): boolean {
	return input.write || input.setups.length > 0 || input.indexes.length > 0 || input.analyzeTables.length > 0;
}

async function measureInTransaction(tx: Tx, capabilities: Capabilities, input: MeasureInput): Promise<Measurement> {
	if (input.setups.length > 0) input.progress.step("setup");

	await runSetups(tx, input.setups);

	if (input.indexes.length > 0) input.progress.step("building the index");

	const indexes = await createIndexes(tx, input.indexes);

	await analyzeTables(tx, input.analyzeTables);
	await tx.rows(`SET LOCAL plan_cache_mode = ${input.mode === "generic" ? "force_generic_plan" : "force_custom_plan"}`);

	const execute = await prepareQuery(tx, input.query, input.params);
	const options = explainOptions(capabilities, input.write);
	const results = await explainRuns(tx, options, execute, input);
	const textPlan = await explainText(tx, options, execute);
	const summary = summarize(results);
	const shownPlan = trimPlan(textPlan, input.full);
	const used = indexesUsed(planOf(summary.representative));
	const indexOnly = indexes.length > 0 ? await indexOnlyCapable(tx, execute) : [];

	return {
		mode: input.mode,
		explainOptions: options,
		cold: summary.cold,
		median: summary.median,
		runs: summary.runs,
		findings: summary.findings,
		plan: summary.representative,
		planShape: planShape(planOf(summary.representative)),
		textPlan: shownPlan.text,
		hiddenPlanLines: shownPlan.hidden,
		rowCount: summary.median.rows,
		resultHash: input.checkResults ? await resultHash(tx, input.query, execute) : undefined,
		genericShape: input.mode === "generic" ? await genericShape(tx, capabilities, input.query) : undefined,
		indexes: indexes.map(({ name, ddl, sizeBytes, table, visibleShare }) => ({
			name,
			ddl,
			sizeBytes,
			used: used.includes(name),
			table,
			visibleShare,
			indexOnly: indexOnly.includes(name),
		})),
		indexesUsed: used,
	};
}

/** Seed of `random()` set before any setup script, so seeds built with random() are reproducible. */
export const SETUP_SEED = 0.42;

/**
 * Runs setup scripts (several statements allowed) after the safety check, inside the open transaction,
 * after `setseed(SETUP_SEED)` so the same scripts always write the same data.
 */
export async function runSetups(tx: Tx, setups: SetupScript[]): Promise<void> {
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

/** A candidate index created in the open transaction, with its oid for catalog reads. */
export type NewIndex = Omit<CreatedIndex, "used" | "indexOnly"> & { oid: number };

/**
 * Creates each `--index` DDL in the open transaction (one CREATE [UNIQUE] INDEX each, checked) and
 * returns the indexes it added. Contract: a DDL of another shape is a UsageError.
 */
export async function createIndexes(tx: Tx, ddls: string[]): Promise<NewIndex[]> {
	const created: NewIndex[] = [];

	for (const ddl of ddls) {
		assertIndexDdl(ddl);

		const before = await indexOids(tx);

		await withContext(`--index "${ddl}"`, () => tx.script(ddl));

		const added = (await indexOids(tx)).filter((oid) => !before.includes(oid));
		const rows = await tx.rows(
			`SELECT c.oid::int8::float8 AS oid, c.relname AS name, pg_relation_size(c.oid)::float8 AS size,
			        i.indrelid::regclass::text AS table_name,
			        CASE WHEN t.relpages = 0 THEN 1 ELSE t.relallvisible::float8 / t.relpages END AS visible_share
			 FROM pg_class c
			 JOIN pg_index i ON i.indexrelid = c.oid
			 JOIN pg_class t ON t.oid = i.indrelid
			 WHERE c.oid = ANY('{${added.join(",")}}'::oid[])
			 ORDER BY c.relname`,
		);

		created.push(
			...rows.map((row) => ({
				oid: num(row, "oid"),
				name: str(row, "name"),
				ddl,
				sizeBytes: num(row, "size"),
				table: str(row, "table_name"),
				visibleShare: num(row, "visible_share"),
			})),
		);
	}

	return created;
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

/** ANALYZE each table (names validated) inside the open transaction. */
export async function analyzeTables(tx: Tx, tables: string[]): Promise<void> {
	for (const table of tables) {
		if (!TABLE_NAME.test(table))
			throw new UsageError(`--analyze expects table names like orders or app.orders (got "${table}").`);

		await withContext(`--analyze ${table}`, () => tx.rows(`ANALYZE ${table}`));
	}
}

/**
 * Prepares the query as `khazad_q` and returns the EXECUTE call with the parameters as literals
 * quoted by the server (`quote_nullable`), so the planner sees the real values on a custom plan.
 * Contract: throws when `--params` does not match the `$n` placeholders.
 */
export async function prepareQuery(tx: Tx, query: MeasuredQuery, params: unknown[]): Promise<string> {
	if (params.length !== query.paramCount)
		throw new UsageError(
			`the query uses ${query.paramCount} parameter(s) ($1..$${query.paramCount}) but --params has ${params.length} value(s).`,
		);

	await withContext("PREPARE", () => tx.command(`PREPARE ${STATEMENT} AS ${query.text}`));

	const literals = await quoteParams(tx, params);

	return literals.length === 0 ? `EXECUTE ${STATEMENT}` : `EXECUTE ${STATEMENT}(${literals.join(", ")})`;
}

/**
 * Plain `EXPLAIN (VERBOSE, FORMAT JSON)` of the query with these params as a custom plan, nothing executed:
 * schema-qualified relations and alias-qualified columns for catalog reads. Deallocates its statement.
 */
export async function verbosePlan(tx: Tx, query: MeasuredQuery, params: unknown[]): Promise<JsonObject> {
	await tx.rows("SET LOCAL plan_cache_mode = force_custom_plan");

	const execute = await prepareQuery(tx, query, params);

	try {
		const rows = await withContext("EXPLAIN (VERBOSE)", () => tx.rows(`EXPLAIN (VERBOSE, FORMAT JSON) ${execute}`));

		return parseJsonPlan(rows[0]?.["QUERY PLAN"]);
	} finally {
		await deallocateQuery(tx);
	}
}

/** Drops the statement `prepareQuery` made, so the next PREPARE plans against the current catalog. */
export async function deallocateQuery(tx: Tx): Promise<void> {
	await tx.rows(`DEALLOCATE ${STATEMENT}`);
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

function explainOptions(capabilities: Capabilities, write: boolean): string[] {
	const options = ["ANALYZE", "BUFFERS", "SETTINGS"];

	if (supports(capabilities, "SERIALIZE") && !write) options.push("SERIALIZE");

	if (supports(capabilities, "MEMORY")) options.push("MEMORY");

	if (supports(capabilities, "IO")) options.push("IO");

	if (write && supports(capabilities, "WAL")) options.push("WAL");

	return options;
}

async function explainRuns(tx: Tx, options: string[], execute: string, input: MeasureInput): Promise<JsonObject[]> {
	const results: JsonObject[] = [];
	const { runs, progress } = input;

	for (let run = 0; run < runs; run += 1) {
		progress.step(run === 0 ? "cold run" : `warm run ${run}/${runs - 1}`, { done: run, total: runs });

		const rows = await isolatedRun(tx, `EXPLAIN (${options.join(", ")}, FORMAT JSON) ${execute}`);

		results.push(parseJsonPlan(rows[0]?.["QUERY PLAN"]));
	}

	return results;
}

/**
 * Runs one statement in a savepoint rolled back right after, so the next run sees the same state.
 * Contract: a failed statement is rolled back to the savepoint too, the transaction stays usable, and
 * its error is rethrown as a DatabaseError labelled `label`.
 */
export async function isolatedRun(tx: Tx, text: string, label = "EXPLAIN") {
	await tx.rows("SAVEPOINT khazad_run");

	try {
		const rows = await withContext(label, () => tx.rows(text));

		await releaseRun(tx);

		return rows;
	} catch (error) {
		await releaseRun(tx).catch(() => undefined);

		throw error;
	}
}

async function releaseRun(tx: Tx): Promise<void> {
	await tx.rows("ROLLBACK TO SAVEPOINT khazad_run");
	await tx.rows("RELEASE SAVEPOINT khazad_run");
}

async function indexOnlyCapable(tx: Tx, execute: string): Promise<string[]> {
	await tx.rows("SAVEPOINT khazad_index_only");

	try {
		for (const scan of ["seqscan", "bitmapscan"]) await tx.rows(`SET LOCAL enable_${scan} = off`);

		const rows = await withContext("EXPLAIN (index only)", () => tx.rows(`EXPLAIN (FORMAT JSON) ${execute}`));

		return indexOnlyScans(planOf(parseJsonPlan(rows[0]?.["QUERY PLAN"])));
	} finally {
		await tx.rows("ROLLBACK TO SAVEPOINT khazad_index_only");
		await tx.rows("RELEASE SAVEPOINT khazad_index_only");
	}
}

/** The JSON plan of an EXPLAIN (FORMAT JSON) row value. Contract: throws a KhazadError on any other output. */
export function parseJsonPlan(value: unknown): JsonObject {
	const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
	const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed;

	if (!isObject(first)) throw new KhazadError("unexpected EXPLAIN output: no JSON plan returned.");

	return first;
}

async function explainText(tx: Tx, options: string[], execute: string): Promise<string> {
	const rows = await isolatedRun(tx, `EXPLAIN (${options.join(", ")}) ${execute}`);

	return rows.map((row) => str(row, "QUERY PLAN")).join("\n");
}

interface Summary {
	cold: RunMetrics;
	median: RunMetrics;
	runs: RunMetrics[];
	representative: JsonObject;
	findings: Finding[];
}

function summarize(results: JsonObject[]): Summary {
	const runs = results.map(metricsOf);
	const warmResults = warmRuns(results);
	const warm = warmResults.map(metricsOf);
	const medianMetrics = medianOf(warm);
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

/** Root plan node of an EXPLAIN JSON result. */
export function planOf(result: JsonObject): JsonObject {
	return isObject(result.Plan) ? result.Plan : {};
}

function metricsOf(result: JsonObject): RunMetrics {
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
		rows: num(plan, "Actual Rows") * Math.max(num(plan, "Actual Loops"), 1),
	};
}

function medianOf(runs: RunMetrics[]): RunMetrics {
	const pick = (key: keyof RunMetrics) => median(runs.map((run) => run[key]).filter((value) => value !== undefined));
	const optional = (key: keyof RunMetrics) => (runs.some((run) => run[key] !== undefined) ? pick(key) : undefined);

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
		rows: pick("rows"),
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
		`PREPARE ${CHECK_STATEMENT} AS SELECT count(*)::float8 AS n, md5(coalesce(string_agg(t::text, E'\\n' ORDER BY t::text), '')) AS h FROM (${query.text}) t`,
	);

	const rows = await tx.rows(execute.replace(STATEMENT, CHECK_STATEMENT));
	const [row] = rows;

	return row ? `${num(row, "n")} rows, md5 ${str(row, "h")}` : "";
}

async function genericShape(tx: Tx, capabilities: Capabilities, query: MeasuredQuery): Promise<string | undefined> {
	if (!supports(capabilities, "GENERIC_PLAN") || query.paramCount === 0) return undefined;

	const rows = await tx.rows(`EXPLAIN (GENERIC_PLAN) ${query.text}`);

	return rows.map((row) => str(row, "QUERY PLAN")).join("\n");
}
