import {
	columnReferences,
	type PlanColumn,
	type PlanRelation,
	planNodes,
	planRelations,
} from "@packages/kit/plan-columns";
import { quoteIdentifier } from "@packages/kit/sql-text";
import {
	bool,
	compareText,
	isObject,
	type JsonObject,
	num,
	numList,
	optNum,
	optStr,
	str,
	strList,
} from "@packages/kit/values";
import {
	REDUNDANT_FOR_TABLES_SQL,
	readColumns,
	readExtended,
	readTableIndexes,
	type TableIndex,
} from "@packages/pg/catalog";
import type { Tx } from "@packages/pg/connection";
import { hasStaleStats, isSmallData, type TableFacts } from "../domain/plan-analysis.ts";

const CONDITION_KEYS = ["Index Cond", "Recheck Cond", "Filter", "Join Filter", "Hash Cond", "Merge Cond"];
const KEY_LISTS = ["Sort Key", "Group Key"];
const INDOPTION_DESC = 1;
const INDOPTION_NULLS_FIRST = 2;
const HOUR_SECONDS = 3600;

function planColumns(root: JsonObject, relations: Map<string, PlanRelation>): PlanColumn[] {
	const expressions = planNodes(root).flatMap((node) => [
		...CONDITION_KEYS.map((key) => optStr(node, key)).filter((value): value is string => value !== undefined),
		...KEY_LISTS.flatMap((key) => strList(node, key)),
	]);

	return expressions.flatMap((expression) =>
		columnReferences(expression, relations).map(({ schema, name, column }) => ({ schema, name, column })),
	);
}

export interface TableRow {
	name: string;
	schema: string;
	table: string;
	oid: number;
	rows: number;
	pages: number;
	currentPages: number;
	liveRows: number;
	vacuumedSinceAnalyze: boolean;
	totalBytes: number;
	analyzeAge: number | undefined;
	autoanalyzeAge: number | undefined;
	hasStats: boolean;
	modifiedSinceAnalyze: number;
	stale: boolean;
	writesPerHour: number | undefined;
	hotRatio: number | undefined;
	small: boolean;
}

/**
 * Size, freshness and write activity of the given relations, ordered by total size descending then name.
 */
export async function readTables(tx: Tx, relations: PlanRelation[]): Promise<TableRow[]> {
	const rows: TableRow[] = [];

	for (const relation of relations) {
		const [row] = await tx.rows(TABLE_SQL, [`${quoteIdentifier(relation.schema)}.${quoteIdentifier(relation.name)}`]);

		if (row) rows.push(tableRow(relation, row));
	}

	return rows.sort((a, b) => b.totalBytes - a.totalBytes || compareText(a.name, b.name));
}

const TABLE_SQL = `
	SELECT c.oid::int8::float8 AS oid, greatest(c.reltuples, 0)::float8 AS reltuples, c.relpages::float8 AS pages,
	       (pg_relation_size(c.oid) / current_setting('block_size')::int)::float8 AS current_pages,
	       coalesce(s.n_live_tup, 0)::float8 AS live,
	       coalesce(greatest(s.last_vacuum, s.last_autovacuum) > greatest(s.last_analyze, s.last_autoanalyze), false)
	         AS vacuumed_since_analyze,
	       pg_total_relation_size(c.oid)::float8 AS total_bytes,
	       extract(epoch FROM now() - s.last_analyze)::float8 AS analyze_age,
	       extract(epoch FROM now() - s.last_autoanalyze)::float8 AS autoanalyze_age,
	       coalesce(s.n_mod_since_analyze, 0)::float8 AS modified,
	       (coalesce(s.n_tup_ins, 0) + coalesce(s.n_tup_upd, 0) + coalesce(s.n_tup_del, 0))::float8 AS writes,
	       extract(epoch FROM now() - coalesce(d.stats_reset, pg_postmaster_start_time()))::float8 AS counters_age,
	       CASE WHEN s.n_tup_upd > 0 THEN s.n_tup_hot_upd::float8 / s.n_tup_upd END AS hot_ratio,
	       EXISTS (SELECT 1 FROM pg_stats p WHERE p.schemaname = n.nspname AND p.tablename = c.relname) AS has_stats
	FROM pg_class c
	JOIN pg_namespace n ON n.oid = c.relnamespace
	LEFT JOIN pg_stat_all_tables s ON s.relid = c.oid
	CROSS JOIN pg_stat_database d
	WHERE c.oid = to_regclass($1) AND d.datname = current_database()`;

function tableRow(relation: PlanRelation, row: JsonObject): TableRow {
	const facts: TableFacts = {
		name: `${relation.schema}.${relation.name}`,
		schema: relation.schema,
		table: relation.name,
		rows: num(row, "reltuples"),
		pages: num(row, "pages"),
		currentPages: num(row, "current_pages"),
		liveRows: num(row, "live"),
		vacuumedSinceAnalyze: bool(row, "vacuumed_since_analyze"),
		hasStats: bool(row, "has_stats"),
		modifiedSinceAnalyze: num(row, "modified"),
	};
	const countersAge = optNum(row, "counters_age");

	return {
		...facts,
		oid: num(row, "oid"),
		totalBytes: num(row, "total_bytes"),
		analyzeAge: optNum(row, "analyze_age"),
		autoanalyzeAge: optNum(row, "autoanalyze_age"),
		stale: hasStaleStats(facts),
		writesPerHour: countersAge ? (num(row, "writes") / countersAge) * HOUR_SECONDS : undefined,
		hotRatio: optNum(row, "hot_ratio"),
		small: isSmallData(facts),
	};
}

export interface IndexRow {
	table: string;
	name: string;
	columns: string[];
	predicate: string | undefined;
	unique: boolean;
	primary: boolean;
	valid: boolean;
	method: string;
	sizeBytes: number;
	idxScan: number;
	coveredBy: string[];
}

/**
 * Indexes of the given tables: columns with order, nulls and non-default opclass, INCLUDE columns,
 * predicate, flags, size, scans and the indexes that make it redundant. Ordered by size desc then name.
 */
export async function readIndexes(tx: Tx, tables: TableRow[]): Promise<IndexRow[]> {
	const redundant = await tx.rows(REDUNDANT_FOR_TABLES_SQL, [`{${tables.map((table) => table.oid).join(",")}}`]);
	const indexes: IndexRow[] = [];

	for (const table of tables) {
		const tableIndexes = await readTableIndexes(tx, table.oid);

		indexes.push(...tableIndexes.map((index) => indexRow(table, index, redundant)));
	}

	return indexes.sort((a, b) => b.sizeBytes - a.sizeBytes || compareText(a.name, b.name));
}

function indexRow(table: TableRow, index: TableIndex, redundant: JsonObject[]): IndexRow {
	const { name, keyCount, opclasses, options } = index;
	const columns = index.columns.map((column, position) =>
		position < keyCount ? keyColumn(column, opclasses[position] ?? "", options[position] ?? 0) : `${column} (INCLUDE)`,
	);

	return {
		table: table.name,
		name,
		columns,
		predicate: index.predicate,
		unique: index.unique,
		primary: index.primary,
		valid: index.valid,
		method: index.method,
		sizeBytes: index.sizeBytes,
		idxScan: index.idxScan,
		coveredBy: redundant
			.filter(
				(item) =>
					str(item, "schema_name") === table.schema &&
					str(item, "table_name") === table.table &&
					str(item, "index_name") === name,
			)
			.map((item) => str(item, "covered_by"))
			.sort(),
	};
}

function keyColumn(column: string, opclass: string, option: number): string {
	const descending = (option & INDOPTION_DESC) !== 0;
	const nullsFirst = (option & INDOPTION_NULLS_FIRST) !== 0;
	const order = descending ? " DESC" : "";
	const nulls = nullsFirst === descending ? "" : nullsFirst ? " NULLS FIRST" : " NULLS LAST";

	return `${column}${opclass ? ` ${opclass}` : ""}${order}${nulls}`;
}

interface ColumnStats {
	table: string;
	column: string;
	nullFrac: number | undefined;
	nDistinct: number | undefined;
	correlation: number | undefined;
	mostCommon: { value: string; freq: number }[];
}

export interface TableStatistics {
	columns: ColumnStats[];
	extended: { table: string; name: string; definition: string }[];
}

/**
 * pg_stats of the plan columns (top 3 most common values) and the extended statistics of their tables,
 * ordered by table then column.
 */
export async function readStatistics(tx: Tx, tables: TableRow[], columns: PlanColumn[]): Promise<TableStatistics> {
	const stats: TableStatistics = { columns: [], extended: [] };

	for (const table of [...tables].sort((a, b) => compareText(a.name, b.name))) {
		const names = [
			...new Set(
				columns
					.filter((column) => column.schema === table.schema && column.name === table.table)
					.map((column) => column.column),
			),
		];

		if (names.length > 0)
			stats.columns.push(
				...(await readColumns(tx, table.schema, table.table, names)).map((row) => columnStats(table.name, row)),
			);

		stats.extended.push(
			...(await readExtended(tx, table.oid)).map((row) => ({
				table: table.name,
				name: str(row, "name"),
				definition: str(row, "definition"),
			})),
		);
	}

	return stats;
}

function columnStats(table: string, row: JsonObject): ColumnStats {
	const values = strList(row, "mcv").slice(0, 3);
	const freqs = numList(row, "mcf");

	return {
		table,
		column: str(row, "column_name"),
		nullFrac: optNum(row, "null_frac"),
		nDistinct: optNum(row, "n_distinct"),
		correlation: optNum(row, "correlation"),
		mostCommon: values.map((value, index) => ({ value, freq: freqs[index] ?? 0 })),
	};
}

/** Plan relations of several VERBOSE plans merged, ordered by qualified name. */
export function mergeRelations(plans: JsonObject[]): { relations: PlanRelation[]; columns: PlanColumn[] } {
	const relations = new Map<string, PlanRelation>();
	const columns = new Map<string, PlanColumn>();

	for (const plan of plans) {
		const root = isObject(plan.Plan) ? plan.Plan : {};
		const byAlias = planRelations(root);

		for (const relation of byAlias.values()) relations.set(`${relation.schema}.${relation.name}`, relation);

		for (const column of planColumns(root, byAlias))
			columns.set(`${column.schema}.${column.name}.${column.column}`, column);
	}

	return {
		relations: [...relations.entries()].sort(([a], [b]) => compareText(a, b)).map(([, relation]) => relation),
		columns: [...columns.entries()].sort(([a], [b]) => compareText(a, b)).map(([, column]) => column),
	};
}
