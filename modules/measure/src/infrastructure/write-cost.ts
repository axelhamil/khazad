import { DatabaseError, describeError, sqlstateOf, UsageError } from "@packages/kit/errors";
import { quoteIdentifier } from "@packages/kit/sql-text";
import { median, num, optStr, str } from "@packages/kit/values";
import { type Capabilities, supports } from "@packages/pg/capabilities";
import type { Session, Tx } from "@packages/pg/connection";
import type { RunSetup } from "@packages/pg/repo-driver";
import { warmRuns } from "../domain/measurement.ts";
import { nodeBuffers } from "../domain/plan-analysis.ts";
import type { WriteCost, WriteSample, WriteSamples } from "../domain/verification.ts";
import { createIndexes, inSavepoint, isolatedRun, jsonPlanOf, planOf, runSetups } from "./measure.ts";

const SAMPLE_ROWS = 100;
const WRITE_RUNS = 4;
const SAVEPOINT = "khazad_index";

interface WriteTarget {
	table: string;
	update: string | undefined;
	rows: number;
}

export async function measureWriteCosts(session: Session, setups: RunSetup[], ddls: string[]): Promise<WriteCost[]> {
	if (ddls.length === 0) return [];

	return session.transaction("write", async (tx) => {
		await runSetups(tx, setups);
		await tx.rows("SET LOCAL synchronize_seqscans = off");

		const costs: WriteCost[] = [];

		for (const ddl of ddls) costs.push(await indexWriteCost(tx, session.capabilities, ddl));

		return costs;
	});
}

async function indexWriteCost(tx: Tx, capabilities: Capabilities, ddl: string): Promise<WriteCost> {
	if (!supports(capabilities, "WAL")) return { index: ddl, error: "EXPLAIN (WAL) needs PostgreSQL 13 or later" };

	return inSavepoint(tx, SAVEPOINT, () => costOrRefusal(tx, ddl));
}

async function costOrRefusal(tx: Tx, ddl: string): Promise<WriteCost> {
	try {
		return await measuredCost(tx, ddl);
	} catch (error) {
		if (!(error instanceof DatabaseError) && sqlstateOf(error) === undefined) throw error;

		return { index: ddl, error: describeError(error) };
	}
}

async function measuredCost(tx: Tx, ddl: string): Promise<WriteCost> {
	const target = await writeTarget(tx, ddl);

	await tx.rows(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
	await silenceTriggers(tx, target.table);

	const without = await writeSamples(tx, target);

	await createIndexes(tx, [ddl]);

	return { index: ddl, table: target.table, rows: target.rows, without, with: await writeSamples(tx, target) };
}

async function writeTarget(tx: Tx, ddl: string): Promise<WriteTarget> {
	const [created] = await createIndexes(tx, [ddl]);

	if (!created) throw new UsageError(`--index "${ddl}" created no index (IF NOT EXISTS on an existing name?).`);

	const [row] = await tx.rows(
		`SELECT i.indrelid::regclass::text AS table_name, a.attname AS key_column
		 FROM pg_index i
		 LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
		 WHERE i.indexrelid = ($1::text)::oid`,
		[String(created.oid)],
	);

	if (!row) throw new UsageError(`--index "${ddl}": its table is not in pg_index.`);

	const table = str(row, "table_name");
	const key = optStr(row, "key_column");

	await silenceTriggers(tx, table);

	const [count] = await tx.rows(`SELECT count(*)::float8 AS n FROM (SELECT 1 FROM ${table} LIMIT ${SAMPLE_ROWS}) s`);

	return {
		table,
		update: key === undefined ? undefined : await otherValueUpdate(tx, table, quoteIdentifier(key)),
		rows: count ? num(count, "n") : 0,
	};
}

async function silenceTriggers(tx: Tx, table: string): Promise<void> {
	await tx.attempt("SET LOCAL session_replication_role = replica");
	await tx.rows(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
}

function sampleOf(table: string): string {
	return `ctid = ANY(ARRAY(SELECT ctid FROM ${table} LIMIT ${SAMPLE_ROWS}))`;
}

async function otherValueUpdate(tx: Tx, table: string, key: string): Promise<string | undefined> {
	const [row] = await tx.rows(
		`SELECT quote_literal(khazad_one.value::text) AS value, quote_literal(khazad_other.value::text) AS other,
		        pg_typeof(khazad_one.value)::text AS type
		 FROM (SELECT ${key} AS value FROM ${table} WHERE ${key} IS NOT NULL LIMIT 1) khazad_one
		 CROSS JOIN LATERAL (
		   SELECT ${key} AS value FROM ${table}
		   WHERE ${key} IS NOT NULL AND ROW(${key})::record *<> ROW(khazad_one.value)::record LIMIT 1
		 ) khazad_other`,
	);

	if (!row) return undefined;

	const [value, other] = [`${str(row, "value")}::${str(row, "type")}`, `${str(row, "other")}::${str(row, "type")}`];
	const update = `UPDATE ${table} SET ${key} = CASE WHEN ROW(${key})::record *= ROW(${value})::record THEN ${other} ELSE ${value} END WHERE ${sampleOf(table)}`;

	return (await tx.attempt(update)) ? update : undefined;
}

async function writeSamples(tx: Tx, target: WriteTarget): Promise<WriteSamples> {
	const insert = `WITH moved AS (DELETE FROM ${target.table} WHERE ${sampleOf(target.table)} RETURNING *) INSERT INTO ${target.table} OVERRIDING SYSTEM VALUE SELECT * FROM moved`;

	return {
		insert: await writeSample(tx, insert),
		update: target.update ? await writeSample(tx, target.update) : undefined,
	};
}

async function writeSample(tx: Tx, statement: string): Promise<WriteSample> {
	const runs: WriteSample[] = [];

	for (let run = 0; run < WRITE_RUNS; run += 1) {
		const rows = await isolatedRun(
			tx,
			`EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) ${statement}`,
			"write cost sample",
		);
		const plan = planOf(jsonPlanOf(rows));

		runs.push({
			walBytes: num(plan, "WAL Bytes"),
			walRecords: num(plan, "WAL Records"),
			buffers: nodeBuffers(plan),
		});
	}

	const warm = warmRuns(runs);

	return {
		walBytes: median(warm.map((run) => run.walBytes)),
		walRecords: median(warm.map((run) => run.walRecords)),
		buffers: median(warm.map((run) => run.buffers)),
	};
}
