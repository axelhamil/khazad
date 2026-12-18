import { UsageError } from "@packages/kit/errors";
import { quoteIdentifier } from "@packages/kit/sql-text";
import { optStr, str, strList } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";
import {
	type ColumnRef,
	columnLabel,
	matchParams,
	type ParamMatch,
	type PickedValue,
	pickStatisticValues,
	qualifiedName,
	type TableRef,
} from "../domain/param-matching.ts";

interface ParamValue {
	param: number;
	column: string;
	type: string;
	operator: string;
	value: unknown;
	rule: string;
}

export interface Scenario {
	name: "hot" | "cold" | "given";
	params: unknown[];
	values: ParamValue[];
}

interface ResolvedColumn {
	schema: string;
	table: string;
	column: string;
	type: string;
}

type MappedParam = { hot: ParamValue; cold: ParamValue } | { unmapped: string };

/**
 * Builds the `hot` and `cold` scenarios of a query without `--params`: each `$n` mapped to its column,
 * hot = first most_common_vals entry (else the median histogram bound), cold = last most_common_vals
 * entry (else the first histogram bound), cast to the column type by the server.
 * Contract: throws a UsageError listing the params that cannot be mapped or have no statistics.
 */
export async function statisticalScenarios(tx: Tx, sql: string, paramCount: number): Promise<Scenario[]> {
	if (paramCount === 0) return [{ name: "given", params: [], values: [] }];

	const { matches, tables } = matchParams(sql);
	const unmapped: string[] = [];
	const hot: ParamValue[] = [];
	const cold: ParamValue[] = [];

	for (let param = 1; param <= paramCount; param += 1) {
		const mapped = await mapParam(tx, param, matches, tables);

		if ("unmapped" in mapped) {
			unmapped.push(mapped.unmapped);
			continue;
		}

		hot.push(mapped.hot);
		cold.push(mapped.cold);
	}

	if (unmapped.length > 0)
		throw new UsageError(
			`cannot derive parameters from statistics: ${unmapped.join("; ")}. Pass --params '[...]' (patterns: col = $n, <, <=, >, >=, LIKE, IN ($n, ...), = ANY($n)).`,
		);

	return [
		{ name: "hot", params: hot.map((item) => item.value), values: hot },
		{ name: "cold", params: cold.map((item) => item.value), values: cold },
	];
}

async function mapParam(
	tx: Tx,
	param: number,
	matches: ParamMatch[],
	tables: Map<string, TableRef>,
): Promise<MappedParam> {
	const match = matches.find((candidate) => candidate.param === param);

	if (!match) return { unmapped: `$${param} is not compared with a column` };

	const column = await resolveColumn(tx, match.column, tables);

	if (!column)
		return { unmapped: `$${param} compares ${columnLabel(match.column)}, which no FROM/JOIN table resolves` };

	const statistics = await statisticsOf(tx, column);
	const target = `$${param} (${column.schema}.${column.table}.${column.column})`;
	const table = `${quoteIdentifier(column.schema)}.${quoteIdentifier(column.table)}`;

	if (!statistics) return { unmapped: `${target} has no pg_stats: ANALYZE ${table} or --analyze` };

	const picked = pickStatisticValues(statistics.mcv, statistics.hist);

	if (!picked)
		return { unmapped: `${target} has pg_stats but neither most_common_vals nor histogram_bounds (all NULL?)` };

	return {
		hot: await paramValue(tx, match, column, picked.hot),
		cold: await paramValue(tx, match, column, picked.cold),
	};
}

async function resolveColumn(
	tx: Tx,
	ref: ColumnRef,
	tables: Map<string, TableRef>,
): Promise<ResolvedColumn | undefined> {
	const qualified = ref.qualifier ? tables.get(ref.qualifier) : undefined;
	const candidates = qualified ? [qualified] : ref.qualifier ? [] : uniqueTables(tables);
	const found: ResolvedColumn[] = [];

	for (const table of candidates) {
		const [row] = await tx.rows(
			`SELECT n.nspname AS schema, c.relname AS table_name, a.attname AS column_name,
			        format_type(a.atttypid, a.atttypmod) AS type
			 FROM pg_attribute a
			 JOIN pg_class c ON c.oid = a.attrelid
			 JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE a.attrelid = to_regclass($1) AND a.attname = $2 AND a.attnum > 0 AND NOT a.attisdropped`,
			[qualifiedName(table), ref.column],
		);

		if (row)
			found.push({
				schema: str(row, "schema"),
				table: str(row, "table_name"),
				column: str(row, "column_name"),
				type: str(row, "type"),
			});
	}

	return found.length === 1 ? found[0] : undefined;
}

function uniqueTables(tables: Map<string, TableRef>): TableRef[] {
	const seen = new Map<string, TableRef>();

	for (const table of tables.values()) seen.set(qualifiedName(table), table);

	return [...seen.values()];
}

async function statisticsOf(tx: Tx, column: ResolvedColumn): Promise<{ mcv: string[]; hist: string[] } | undefined> {
	const [row] = await tx.rows(
		`SELECT most_common_vals::text::text[] AS mcv, histogram_bounds::text::text[] AS hist
		 FROM pg_stats WHERE schemaname = $1 AND tablename = $2 AND attname = $3`,
		[column.schema, column.table, column.column],
	);

	return row ? { mcv: strList(row, "mcv"), hist: strList(row, "hist") } : undefined;
}

async function paramValue(tx: Tx, match: ParamMatch, column: ResolvedColumn, picked: PickedValue): Promise<ParamValue> {
	const [row] = await tx.rows(`SELECT ($1::text)::${column.type}::text AS value`, [picked.text]);
	const text = row ? (optStr(row, "value") ?? picked.text) : picked.text;

	return {
		param: match.param,
		column: `${column.schema}.${column.table}.${column.column}`,
		type: column.type,
		operator: match.operator,
		value: match.shape === "array" ? [text] : text,
		rule: picked.rule,
	};
}
