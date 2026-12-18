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

type MappedParam = { hot: ParamValue; cold: ParamValue; largest: ParamValue | undefined } | { unmapped: string };

/** A scenario of verify: the investigate ones plus `largest_tenant` (a param on a tenant column). */
export type VerifyScenario = Omit<Scenario, "name"> & { name: Scenario["name"] | "largest_tenant" };

interface MappedParams {
	hot: ParamValue[];
	cold: ParamValue[];
	largest: ParamValue[];
	tenant: boolean;
}

/**
 * Builds the `hot` and `cold` scenarios of a query without `--params`: each `$n` mapped to its column,
 * hot = first most_common_vals entry (else the median histogram bound), cold = last most_common_vals
 * entry (else the first histogram bound), cast to the column type by the server.
 * Contract: throws a UsageError listing the params that cannot be mapped or have no statistics.
 */
export async function statisticalScenarios(tx: Tx, sql: string, paramCount: number): Promise<Scenario[]> {
	if (paramCount === 0) return [{ name: "given", params: [], values: [] }];

	const mapped = await mapParams(tx, sql, paramCount, []);

	return [scenarioOf("hot", mapped.hot), scenarioOf("cold", mapped.cold)];
}

/**
 * The scenarios of `statisticalScenarios`, plus `largest_tenant` when a `$n` compares a column named in
 * `tenantColumns` (`col`, `table.col` or `schema.table.col`): that param takes the value with the most
 * rows (exact `count(*)`, ties by value), the others their hot value. [] when the query has no `$n`.
 * Contract: throws a UsageError listing the params that cannot be mapped or have no statistics.
 */
export async function verifyScenarios(
	tx: Tx,
	sql: string,
	paramCount: number,
	tenantColumns: string[],
): Promise<VerifyScenario[]> {
	if (paramCount === 0) return [];

	const mapped = await mapParams(tx, sql, paramCount, tenantColumns);
	const scenarios: VerifyScenario[] = [scenarioOf("hot", mapped.hot), scenarioOf("cold", mapped.cold)];

	if (mapped.tenant) scenarios.push({ ...scenarioOf("hot", mapped.largest), name: "largest_tenant" });

	return scenarios;
}

function scenarioOf(name: Scenario["name"], values: ParamValue[]): Scenario {
	return { name, params: values.map((item) => item.value), values };
}

async function mapParams(tx: Tx, sql: string, paramCount: number, tenantColumns: string[]): Promise<MappedParams> {
	const { matches, tables } = matchParams(sql);
	const unmapped: string[] = [];
	const mapped: MappedParams = { hot: [], cold: [], largest: [], tenant: false };

	for (let param = 1; param <= paramCount; param += 1) {
		const values = await mapParam(tx, param, matches, tables, tenantColumns);

		if ("unmapped" in values) {
			unmapped.push(values.unmapped);
			continue;
		}

		mapped.hot.push(values.hot);
		mapped.cold.push(values.cold);
		mapped.largest.push(values.largest ?? values.hot);
		mapped.tenant ||= values.largest !== undefined;
	}

	if (unmapped.length > 0)
		throw new UsageError(
			`cannot derive parameters from statistics: ${unmapped.join("; ")}. Pass --params '[...]' (patterns: col = $n, <, <=, >, >=, LIKE, IN ($n, ...), = ANY($n)).`,
		);

	return mapped;
}

async function mapParam(
	tx: Tx,
	param: number,
	matches: ParamMatch[],
	tables: Map<string, TableRef>,
	tenantColumns: string[],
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

	const largest = isTenantColumn(column, tenantColumns) ? await largestTenant(tx, column) : undefined;

	return {
		hot: await paramValue(tx, match, column, picked.hot),
		cold: await paramValue(tx, match, column, picked.cold),
		largest: largest && (await paramValue(tx, match, column, largest)),
	};
}

function isTenantColumn(column: ResolvedColumn, tenantColumns: string[]): boolean {
	const names = [
		column.column,
		`${column.table}.${column.column}`,
		`${column.schema}.${column.table}.${column.column}`,
	];

	return tenantColumns.some((tenant) => names.includes(tenant));
}

async function largestTenant(tx: Tx, column: ResolvedColumn): Promise<PickedValue | undefined> {
	const name = quoteIdentifier(column.column);
	const [row] = await tx.rows(
		`SELECT ${name}::text AS value FROM ${quoteIdentifier(column.schema)}.${quoteIdentifier(column.table)}
		 WHERE ${name} IS NOT NULL GROUP BY ${name} ORDER BY count(*) DESC, ${name} LIMIT 1`,
	);
	const value = row ? optStr(row, "value") : undefined;

	return value === undefined ? undefined : { text: value, rule: `largest tenant (most rows of ${column.column})` };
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
