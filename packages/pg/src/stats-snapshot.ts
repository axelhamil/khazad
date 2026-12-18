import { UsageError } from "@packages/kit/errors";
import { bool, type JsonObject, num, numList, optNum, str, strList } from "@packages/kit/values";
import type { Tx } from "./connection.ts";

/** Planner statistics of one column: numbers, plus the most common values only when asked. */
export interface ColumnSnapshot {
	name: string;
	type: string;
	notNull: boolean;
	nullFrac: number;
	nDistinct: number;
	correlation: number;
	mcv: { freqs: number[]; values?: string[] } | null;
}

/** A foreign key of a table, by column names. */
export interface ForeignKeySnapshot {
	columns: string[];
	refSchema: string;
	refTable: string;
	refColumns: string[];
}

/** Row estimate, columns and foreign keys of one table. */
export interface TableSnapshot {
	schema: string;
	name: string;
	rows: number;
	columns: ColumnSnapshot[];
	foreignKeys: ForeignKeySnapshot[];
}

/**
 * Reads the planner statistics (`pg_class.reltuples`, `pg_stats`) and the foreign keys of `tables`
 * (names as `to_regclass` takes them), or of every ordinary and partitioned table outside the system
 * schemas, partitions apart, when the list is empty (a named partition is read as any table). A partitioned
 * table autovacuum never analyzed has no row estimate of its own: its rows are the sum of its leaf partitions'.
 * Never reads a row of a table.
 * Contract: `withMcv` false leaves the most common values out, only their frequencies stay, since the
 * values are row content; a column the planner never analyzed has `nDistinct` 0 (unknown) and no `mcv`;
 * a name that matches no table throws a UsageError.
 */
export async function readStatsSnapshot(tx: Tx, tables: string[], withMcv: boolean): Promise<TableSnapshot[]> {
	const relations = await readRelations(tx, tables);

	return Promise.all(
		relations.map(async (relation) => ({
			schema: str(relation, "schema"),
			name: str(relation, "name"),
			rows: num(relation, "rows"),
			columns: await readColumnSnapshots(tx, relation, withMcv),
			foreignKeys: await readForeignKeys(tx, num(relation, "oid")),
		})),
	);
}

async function readRelations(tx: Tx, tables: string[]): Promise<JsonObject[]> {
	const oids = await Promise.all(tables.map((name) => resolveOid(tx, name)));
	const filter = tables.length > 0 ? "AND c.oid = ANY($1::int8[]::oid[])" : "AND NOT c.relispartition";
	const params = tables.length > 0 ? [`{${oids.join(",")}}`] : [];

	return tx.rows(
		`SELECT c.oid::int8::float8 AS oid, n.nspname AS schema, c.relname AS name,
		        CASE WHEN c.relkind = 'p' AND c.reltuples <= 0 THEN coalesce((
		          SELECT sum(greatest(l.reltuples, 0)) FROM pg_partition_tree(c.oid) t
		          JOIN pg_class l ON l.oid = t.relid WHERE t.isleaf), 0)
		        ELSE c.reltuples END::float8 AS rows
		 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE c.relkind IN ('r', 'p')
		   AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_toast%' ${filter}
		 ORDER BY n.nspname, c.relname`,
		params,
	);
}

async function resolveOid(tx: Tx, name: string): Promise<number> {
	const [row] = await tx.rows("SELECT to_regclass($1)::oid::int8::float8 AS oid", [name]);
	const oid = row ? optNum(row, "oid") : undefined;

	if (oid === undefined)
		throw new UsageError(`table "${name}" not found (check the schema: app.orders, and the search_path).`);

	return oid;
}

async function readColumnSnapshots(tx: Tx, relation: JsonObject, withMcv: boolean): Promise<ColumnSnapshot[]> {
	const rows = await tx.rows(
		`SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
		        s.null_frac::float8 AS null_frac, s.n_distinct::float8 AS n_distinct, s.correlation::float8 AS correlation,
		        s.most_common_vals::text::text[] AS mcv, s.most_common_freqs::float8[] AS mcf
		 FROM pg_attribute a
		 LEFT JOIN LATERAL (
		   SELECT * FROM pg_stats p WHERE p.schemaname = $2 AND p.tablename = $3 AND p.attname = a.attname
		   ORDER BY p.inherited DESC LIMIT 1
		 ) s ON true
		 WHERE a.attrelid = $1::int8::oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
		 ORDER BY a.attnum`,
		[num(relation, "oid"), str(relation, "schema"), str(relation, "name")],
	);

	return rows.map((row) => columnSnapshot(row, withMcv));
}

function columnSnapshot(row: JsonObject, withMcv: boolean): ColumnSnapshot {
	const freqs = numList(row, "mcf");
	const values = strList(row, "mcv");

	return {
		name: str(row, "name"),
		type: str(row, "type"),
		notNull: bool(row, "not_null"),
		nullFrac: num(row, "null_frac"),
		nDistinct: num(row, "n_distinct"),
		correlation: num(row, "correlation"),
		mcv: freqs.length === 0 ? null : { freqs, ...(withMcv ? { values } : {}) },
	};
}

async function readForeignKeys(tx: Tx, oid: number): Promise<ForeignKeySnapshot[]> {
	const rows = await tx.rows(
		`SELECT array(SELECT a.attname FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
		              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS columns,
		        rn.nspname AS ref_schema, rc.relname AS ref_table,
		        array(SELECT a.attname FROM unnest(c.confkey) WITH ORDINALITY k(attnum, ord)
		              JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.ord) AS ref_columns
		 FROM pg_constraint c
		 JOIN pg_class rc ON rc.oid = c.confrelid JOIN pg_namespace rn ON rn.oid = rc.relnamespace
		 WHERE c.conrelid = $1::int8::oid AND c.contype = 'f'
		 ORDER BY c.conname`,
		[oid],
	);

	return rows.map((row) => ({
		columns: strList(row, "columns"),
		refSchema: str(row, "ref_schema"),
		refTable: str(row, "ref_table"),
		refColumns: strList(row, "ref_columns"),
	}));
}
