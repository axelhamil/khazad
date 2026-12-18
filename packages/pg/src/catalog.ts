import { bool, type JsonObject, num, numList, optStr, str, strList } from "@packages/kit/values";
import type { Tx } from "./connection.ts";

const TOP_VALUES = 5;

/** Planner settings shown by probe, in display order. */
export const KEY_SETTINGS = [
	"jit",
	"jit_above_cost",
	"track_io_timing",
	"work_mem",
	"shared_buffers",
	"effective_cache_size",
	"random_page_cost",
	"default_statistics_target",
	"plan_cache_mode",
	"io_method",
	"max_parallel_workers_per_gather",
];

/** Extensions probe and investigate report, in display order. */
export const WATCHED_EXTENSIONS = [
	"pg_stat_statements",
	"hypopg",
	"index_advisor",
	"pg_qualstats",
	"pg_hint_plan",
	"pg_trgm",
	"btree_gin",
	"vector",
	"pg_plan_advice",
];

/** Columns of the user index catalog query (pair with INDEX_FROM): names, definition, size, key arrays. */
export const INDEX_COLUMNS = `
	i.indexrelid, i.indrelid, i.indisunique, i.indisprimary, c.relname AS index_name,
	t.relname AS table_name, n.nspname AS schema_name, am.amname,
	pg_get_indexdef(i.indexrelid) AS definition,
	pg_relation_size(i.indexrelid)::float8 AS size,
	coalesce(pg_get_expr(i.indpred, i.indrelid), '') AS predicate,
	coalesce(pg_get_expr(i.indexprs, i.indrelid), '') AS expressions,
	(string_to_array(i.indkey::text, ' ')::int[])[1:i.indnkeyatts] AS key_columns,
	(string_to_array(i.indclass::text, ' ')::oid[])[1:i.indnkeyatts] AS key_classes,
	(string_to_array(i.indoption::text, ' ')::int[])[1:i.indnkeyatts] AS key_options,
	i.indkey::text AS all_columns, i.indclass::text AS all_classes, i.indcollation::text AS collations`;

/** FROM and WHERE of the user index catalog query: every index outside pg_catalog, information_schema and toast. */
export const INDEX_FROM = `
	FROM pg_index i
	JOIN pg_class c ON c.oid = i.indexrelid
	JOIN pg_class t ON t.oid = i.indrelid
	JOIN pg_namespace n ON n.oid = t.relnamespace
	JOIN pg_am am ON am.oid = c.relam
	WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'`;

function redundantSql(scope: string): string {
	return `
	WITH idx AS (
	  SELECT i.indexrelid, i.indrelid, i.indisunique, i.indisprimary, i.indisvalid, c.relname AS index_name,
	         t.relname AS table_name, n.nspname AS schema_name, am.amname,
	         coalesce(pg_get_expr(i.indpred, i.indrelid), '') AS predicate,
	         i.indexprs IS NOT NULL AS has_expressions, i.indnatts = i.indnkeyatts AS no_include,
	         (string_to_array(i.indkey::text, ' ')::int[])[1:i.indnkeyatts] AS key_columns,
	         (string_to_array(i.indclass::text, ' ')::oid[])[1:i.indnkeyatts] AS key_classes,
	         (string_to_array(i.indoption::text, ' ')::int[])[1:i.indnkeyatts] AS key_options,
	         (string_to_array(i.indcollation::text, ' ')::oid[])[1:i.indnkeyatts] AS key_collations
	  ${INDEX_FROM} ${scope})
	SELECT a.index_name AS index_name, b.index_name AS covered_by, a.schema_name, a.table_name,
	       pg_relation_size(a.indexrelid)::float8 AS size, pg_get_indexdef(a.indexrelid) AS definition
	FROM idx a JOIN idx b
	  ON a.indrelid = b.indrelid AND a.indexrelid <> b.indexrelid AND a.amname = b.amname
	 AND a.predicate = b.predicate AND NOT a.has_expressions AND NOT b.has_expressions
	 AND NOT a.indisunique AND NOT a.indisprimary AND a.no_include AND b.indisvalid
	 AND cardinality(a.key_columns) < cardinality(b.key_columns)
	 AND a.key_columns = b.key_columns[1:cardinality(a.key_columns)]
	 AND a.key_classes = b.key_classes[1:cardinality(a.key_classes)]
	 AND a.key_options = b.key_options[1:cardinality(a.key_options)]
	 AND a.key_collations = b.key_collations[1:cardinality(a.key_collations)]
	ORDER BY a.table_name, a.index_name, b.index_name`;
}

/**
 * Non-unique indexes without INCLUDE columns whose key columns, operator classes, options and collations
 * are a leading prefix of another valid index on the same table with the same method and predicate (the
 * longer one covers them). Size and definition are computed on the result rows only.
 */
export const REDUNDANT_SQL = redundantSql("");

/** `REDUNDANT_SQL` restricted to the tables whose oids `$1` lists (an `oid[]` literal such as `{16384,16390}`). */
export const REDUNDANT_FOR_TABLES_SQL = redundantSql("AND i.indrelid = ANY($1::oid[])");

/**
 * Condition on a `pg_constraint` row `k`: a foreign key whose referencing columns lead no valid, non-partial
 * index, in any order. A delete or key update of the referenced table then scans the whole referencing one.
 */
export const FK_WITHOUT_INDEX = `k.contype = 'f'
	  AND NOT EXISTS (
	    SELECT 1 FROM pg_index i
	    WHERE i.indrelid = k.conrelid AND i.indpred IS NULL AND i.indisvalid
	      AND (string_to_array(i.indkey::text, ' ')::int2[])[1:cardinality(k.conkey)] @> k.conkey
	      AND (string_to_array(i.indkey::text, ' ')::int2[])[1:cardinality(k.conkey)] <@ k.conkey)`;

/** Values and sources of planner settings, in the given order. */
export async function readSettings(tx: Tx, settings: string[] = KEY_SETTINGS): Promise<JsonObject[]> {
	const names = settings.map((name) => `'${name}'`).join(", ");

	return tx.rows(
		`SELECT name, CASE WHEN source = 'session' THEN reset_val || ' (server; on inside khazad runs)' ELSE current_setting(name) END AS value, source FROM pg_settings WHERE name IN (${names}) ORDER BY array_position(ARRAY[${names}], name)`,
	);
}

/** Watched extensions with their available and installed versions, in WATCHED_EXTENSIONS order. */
export async function readExtensions(tx: Tx): Promise<JsonObject[]> {
	const names = WATCHED_EXTENSIONS.map((name) => `'${name}'`).join(", ");

	return tx.rows(
		`SELECT n.name, a.default_version AS available, e.extversion AS installed
		 FROM unnest(ARRAY[${names}]) WITH ORDINALITY AS n(name, position)
		 LEFT JOIN pg_available_extensions a ON a.name = n.name
		 LEFT JOIN pg_extension e ON e.extname = n.name
		 ORDER BY n.position`,
	);
}

/**
 * pg_stats of a table (all columns, or only those given, any name), ordered by column name, top 5 MCVs.
 * One row per column: on an inheritance parent the row of the whole hierarchy (`inherited`), which the
 * planner uses for a query without ONLY, else the table's own.
 */
export async function readColumns(tx: Tx, schema: string, name: string, columns: string[]): Promise<JsonObject[]> {
	const filter = columns.length > 0 ? "AND s.attname = ANY($3::text[])" : "";
	const params: unknown[] = columns.length > 0 ? [schema, name, textArray(columns)] : [schema, name];

	return tx.rows(
		`SELECT DISTINCT ON (s.attname) s.attname AS column_name, s.null_frac::float8 AS null_frac, s.n_distinct::float8 AS n_distinct,
		        (s.most_common_vals::text::text[])[1:${TOP_VALUES}] AS mcv,
		        (s.most_common_freqs)[1:${TOP_VALUES}]::float8[] AS mcf,
		        s.correlation::float8 AS correlation, s.avg_width::float8 AS avg_width
		 FROM pg_stats s
		 WHERE s.schemaname = $1 AND s.tablename = $2 ${filter}
		 ORDER BY s.attname, s.inherited DESC`,
		params,
	);
}

/** Extended statistics objects of a table, ordered by name. */
export async function readExtended(tx: Tx, oid: number): Promise<JsonObject[]> {
	return tx.rows(
		`SELECT stxname AS name, pg_get_statisticsobjdef(oid) AS definition
		 FROM pg_statistic_ext WHERE stxrelid = $1::int8::oid ORDER BY stxname`,
		[oid],
	);
}

/**
 * An index of a table as stats and investigate list it: `columns` holds every column (keys then INCLUDE,
 * `keyCount` of them keys) as `pg_get_indexdef` prints it, `opclasses` the non-default operator class of
 * each column (`""` for the default), `options` its `indoption` bits; `idxScan` counts scans since the
 * last stats reset (`pg_stat_all_indexes`, 0 when absent).
 */
export interface TableIndex {
	name: string;
	definition: string;
	method: string;
	sizeBytes: number;
	idxScan: number;
	valid: boolean;
	unique: boolean;
	primary: boolean;
	predicate: string | undefined;
	keyCount: number;
	columns: string[];
	opclasses: string[];
	options: number[];
}

/** Every index of the table with the given oid, valid or not, ordered by name. */
export async function readTableIndexes(tx: Tx, oid: number): Promise<TableIndex[]> {
	const rows = await tx.rows(TABLE_INDEXES_SQL, [oid]);

	return rows.map((row) => ({
		name: str(row, "name"),
		definition: str(row, "definition"),
		method: str(row, "method"),
		sizeBytes: num(row, "size"),
		idxScan: num(row, "idx_scan"),
		valid: bool(row, "valid"),
		unique: bool(row, "is_unique"),
		primary: bool(row, "is_primary"),
		predicate: optStr(row, "predicate"),
		keyCount: num(row, "key_count"),
		columns: strList(row, "columns"),
		opclasses: strList(row, "opclasses"),
		options: numList(row, "options"),
	}));
}

const TABLE_INDEXES_SQL = `
	SELECT c.relname AS name, pg_get_indexdef(i.indexrelid) AS definition, am.amname AS method,
	       pg_relation_size(i.indexrelid)::float8 AS size, coalesce(s.idx_scan, 0)::float8 AS idx_scan,
	       i.indisvalid AS valid, i.indisunique AS is_unique, i.indisprimary AS is_primary,
	       pg_get_expr(i.indpred, i.indrelid) AS predicate, i.indnkeyatts::float8 AS key_count,
	       ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true) FROM generate_series(1, i.indnatts) k ORDER BY k) AS columns,
	       ARRAY(SELECT CASE WHEN o.opcdefault THEN '' ELSE o.opcname END
	             FROM unnest(i.indclass::oid[]) WITH ORDINALITY u(oid, k) JOIN pg_opclass o ON o.oid = u.oid ORDER BY u.k) AS opclasses,
	       i.indoption::int2[]::float8[] AS options
	FROM pg_index i
	JOIN pg_class c ON c.oid = i.indexrelid
	JOIN pg_am am ON am.oid = c.relam
	LEFT JOIN pg_stat_all_indexes s ON s.indexrelid = i.indexrelid
	WHERE i.indrelid = $1::int8::oid
	ORDER BY c.relname`;

/**
 * A valid index of a table as the index advisor compares it: `table` is `schema.name` unquoted (the
 * format of a VERBOSE plan), `keys` the key columns only (INCLUDE columns left out) with their direction,
 * `column` undefined for an expression key, `partial` the predicate of a partial index.
 */
export interface IndexKeys {
	name: string;
	table: string;
	method: string;
	keys: { column: string | undefined; order: "asc" | "desc" }[];
	unique: boolean;
	partial: string | undefined;
}

/** Valid indexes of the given `schema.name` tables, ordered by table then index name. */
export async function readIndexKeys(tx: Tx, tables: string[]): Promise<IndexKeys[]> {
	const rows = await tx.rows(
		`SELECT c.relname AS name, n.nspname || '.' || t.relname AS table_name, am.amname AS method,
		        i.indisunique AS is_unique, coalesce(pg_get_expr(i.indpred, i.indrelid), '') AS predicate,
		        ARRAY(SELECT coalesce(a.attname::text, '') FROM generate_series(0, i.indnkeyatts - 1) k
		              LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[k] AND i.indkey[k] <> 0
		              ORDER BY k) AS key_columns,
		        ARRAY(SELECT CASE WHEN i.indoption[k] & 1 = 1 THEN 'desc' ELSE 'asc' END
		              FROM generate_series(0, i.indnkeyatts - 1) k ORDER BY k) AS key_orders
		 FROM pg_index i
		 JOIN pg_class c ON c.oid = i.indexrelid
		 JOIN pg_class t ON t.oid = i.indrelid
		 JOIN pg_namespace n ON n.oid = t.relnamespace
		 JOIN pg_am am ON am.oid = c.relam
		 WHERE i.indisvalid AND n.nspname || '.' || t.relname = ANY($1::text[])
		 ORDER BY table_name, name`,
		[textArray(tables)],
	);

	return rows.map((row) => {
		const orders = strList(row, "key_orders");
		const predicate = str(row, "predicate");

		return {
			name: str(row, "name"),
			table: str(row, "table_name"),
			method: str(row, "method"),
			keys: strList(row, "key_columns").map((column, position) => ({
				column: column === "" ? undefined : column,
				order: orders[position] === "desc" ? "desc" : "asc",
			})),
			unique: bool(row, "is_unique"),
			partial: predicate === "" ? undefined : predicate,
		};
	});
}

/**
 * The partitioned parent at the top of the tree of each given `schema.name` table that is a partition
 * (`pg_partition_root`, PostgreSQL 12+), as `schema.name`; tables that are not partitions are left out.
 */
export async function readPartitionRoots(tx: Tx, tables: string[]): Promise<{ table: string; root: string }[]> {
	const rows = await tx.rows(
		`SELECT n.nspname || '.' || c.relname AS table_name, rn.nspname || '.' || r.relname AS root_name
		 FROM pg_class c
		 JOIN pg_namespace n ON n.oid = c.relnamespace
		 JOIN pg_class r ON r.oid = pg_partition_root(c.oid)
		 JOIN pg_namespace rn ON rn.oid = r.relnamespace
		 WHERE c.relispartition AND n.nspname || '.' || c.relname = ANY($1::text[])
		 ORDER BY table_name`,
		[textArray(tables)],
	);

	return rows.map((row) => ({ table: str(row, "table_name"), root: str(row, "root_name") }));
}

/**
 * A `text[]` literal of the values, each double quoted with quotes and backslashes escaped, bound as
 * one parameter and cast with `$n::text[]`: how khazad passes a list of names to its catalog SQL.
 */
export function textArray(values: readonly string[]): string {
	return `{${values.map((value) => `"${value.replace(/["\\]/g, "\\$&")}"`).join(",")}}`;
}
