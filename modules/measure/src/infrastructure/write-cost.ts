import { DatabaseError, describeError, UsageError } from "@packages/kit/errors";
import { quoteIdentifier } from "@packages/kit/sql-text";
import { median, num, optStr, str } from "@packages/kit/values";
import { type Capabilities, supports } from "@packages/pg/capabilities";
import type { Session, Tx } from "@packages/pg/connection";
import { warmRuns } from "../domain/measurement.ts";
import type { WriteCost, WriteSample, WriteSamples } from "../domain/verification.ts";
import { createIndexes, isolatedRun, parseJsonPlan, planOf, runSetups, type SetupScript } from "./measure.ts";

const SAMPLE_ROWS = 100;
const WRITE_RUNS = 4;
const SAVEPOINT = "khazad_index";

interface WriteTarget {
	table: string;
	keyColumn: string | undefined;
	rows: number;
}

/**
 * Measures what each candidate index costs on writes, in one transaction always rolled back: the first
 * `SAMPLE_ROWS` rows of its table in physical order are deleted and reinserted (every index gets an
 * entry), then their first key column is updated in place, under EXPLAIN (ANALYZE, BUFFERS, WAL),
 * without then with the index, warm median of `WRITE_RUNS` runs each in a rolled back savepoint.
 * Contract: a sample write the server refuses (trigger, generated column, RESTRICT) gives an `error`.
 */
export async function measureWriteCosts(session: Session, setups: SetupScript[], ddls: string[]): Promise<WriteCost[]> {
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

	await tx.rows(`SAVEPOINT ${SAVEPOINT}`);

	try {
		return await measuredCost(tx, ddl);
	} catch (error) {
		if (!(error instanceof DatabaseError)) throw error;

		return { index: ddl, error: describeError(error) };
	} finally {
		await tx.rows(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
		await tx.rows(`RELEASE SAVEPOINT ${SAVEPOINT}`);
	}
}

async function measuredCost(tx: Tx, ddl: string): Promise<WriteCost> {
	const target = await writeTarget(tx, ddl);

	await tx.rows(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);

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
	const [count] = await tx.rows(`SELECT count(*)::float8 AS n FROM (SELECT 1 FROM ${table} LIMIT ${SAMPLE_ROWS}) s`);

	return { table, keyColumn: optStr(row, "key_column"), rows: count ? num(count, "n") : 0 };
}

async function writeSamples(tx: Tx, target: WriteTarget): Promise<WriteSamples> {
	const sample = `ctid = ANY(ARRAY(SELECT ctid FROM ${target.table} LIMIT ${SAMPLE_ROWS}))`;
	const insert = `WITH moved AS (DELETE FROM ${target.table} WHERE ${sample} RETURNING *) INSERT INTO ${target.table} OVERRIDING SYSTEM VALUE SELECT * FROM moved`;
	const key = target.keyColumn === undefined ? undefined : quoteIdentifier(target.keyColumn);

	return {
		insert: await writeSample(tx, insert),
		update: key ? await writeSample(tx, `UPDATE ${target.table} SET ${key} = ${key} WHERE ${sample}`) : undefined,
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
		const plan = planOf(parseJsonPlan(rows[0]?.["QUERY PLAN"]));

		runs.push({
			walBytes: num(plan, "WAL Bytes"),
			walRecords: num(plan, "WAL Records"),
			buffers: num(plan, "Shared Hit Blocks") + num(plan, "Shared Read Blocks"),
		});
	}

	const warm = warmRuns(runs);

	return {
		walBytes: median(warm.map((run) => run.walBytes)),
		walRecords: median(warm.map((run) => run.walRecords)),
		buffers: median(warm.map((run) => run.buffers)),
	};
}
