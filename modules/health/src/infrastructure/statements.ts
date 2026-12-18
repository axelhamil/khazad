import { type JsonObject, optNum } from "@packages/kit/values";
import { KHAZAD_SQL_TAG, type Tx } from "@packages/pg/connection";

export interface StatementsData {
	available: boolean;
	message: string;
	resetAgeSeconds: number | undefined;
	rows: JsonObject[];
}

export async function readStatements(tx: Tx, orderColumn: string, limit: number): Promise<StatementsData> {
	const installed = await tx.rows("SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'");

	if (installed.length === 0)
		return {
			available: false,
			message:
				"pg_stat_statements is not installed in this database: on a local database, add shared_preload_libraries=pg_stat_statements and CREATE EXTENSION pg_stat_statements (never on a shared one). Meanwhile, work from the code paths.",
			resetAgeSeconds: undefined,
			rows: [],
		};

	const readable = await tx.attempt("SELECT 1 FROM pg_stat_statements LIMIT 1");

	if (!readable)
		return {
			available: false,
			message:
				"pg_stat_statements is installed but not loaded (shared_preload_libraries) or not readable by this role.",
			resetAgeSeconds: undefined,
			rows: [],
		};

	return {
		available: true,
		message: "",
		resetAgeSeconds: await resetAge(tx),
		rows: await tx.rows(
			`SELECT calls::float8 AS calls, total_exec_time::float8 AS total_ms, mean_exec_time::float8 AS mean_ms,
			        max_exec_time::float8 AS max_ms, rows::float8 / nullif(calls, 0) AS rows_per_call,
			        shared_blks_hit::float8 AS shared_hit, shared_blks_read::float8 AS shared_read,
			        (temp_blks_read + temp_blks_written)::float8 AS temp_blocks, query
			 FROM pg_stat_statements
			 WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
			   AND strpos(query, $1) = 0
			 ORDER BY ${orderColumn} DESC
			 LIMIT ${limit}`,
			[KHAZAD_SQL_TAG],
		),
	};
}

async function resetAge(tx: Tx): Promise<number | undefined> {
	const hasInfo = await tx.rows("SELECT 1 FROM pg_proc WHERE proname = 'pg_stat_statements_info'");

	if (hasInfo.length === 0) return undefined;

	const [row] = await tx.rows(
		"SELECT extract(epoch FROM now() - stats_reset)::float8 AS age FROM pg_stat_statements_info",
	);

	return row ? optNum(row, "age") : undefined;
}
