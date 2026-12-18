import { UsageError } from "@packages/kit/errors";
import { quoteIdentifier } from "@packages/kit/sql-text";
import { isTenantColumn } from "@packages/kit/tenant-columns";
import { optStr, strList } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";
import {
	columnLabel,
	literalValue,
	matchParams,
	type ParamMatch,
	type PickedValue,
	pickStatisticValues,
	type RowClause,
	type ScenarioPicks,
	writtenLiteral,
} from "../domain/param-matching.ts";
import type { TableRef } from "../domain/sql-names.ts";
import { queryTables, writtenParams } from "../domain/written-params.ts";
import { castText, type ParamValue, type ResolvedColumn, resolveColumn, statisticsOf } from "./column-values.ts";
import { deallocating } from "./measure.ts";
import { type ColumnParam, valuesOfOneRow } from "./param-rows.ts";
import { type ScenarioValues, writtenValues } from "./written-values.ts";

export interface Scenario {
	name: "hot" | "cold" | "rare" | "given";
	params: unknown[];
	values: ParamValue[];
}

export type VerifyScenario = Omit<Scenario, "name"> & { name: Scenario["name"] | "largest_tenant" };

type MappedParam = ColumnParam | { param: number; fixed: ScenarioValues };

const TYPES_STATEMENT = "khazad_param_types";

export function givenScenario(params: unknown[]): Scenario {
	return { name: "given", params, values: [] };
}

export async function statisticalScenarios(tx: Tx, sql: string, paramCount: number): Promise<Scenario[]> {
	if (paramCount === 0) return [givenScenario([])];

	const mapped = await mapParams(tx, sql, paramCount, []);

	return pickedScenarios(tx, mapped, ["hot", "cold", "rare"]);
}

export async function verifyScenarios(
	tx: Tx,
	sql: string,
	paramCount: number,
	tenantColumns: string[],
): Promise<VerifyScenario[]> {
	if (paramCount === 0) return [];

	const mapped = await mapParams(tx, sql, paramCount, tenantColumns);

	return pickedScenarios(tx, mapped, ["hot", "cold", "rare", "largest_tenant"]);
}

async function pickedScenarios<N extends keyof ScenarioPicks>(
	tx: Tx,
	mapped: MappedParam[],
	names: N[],
): Promise<(Omit<Scenario, "name"> & { name: N })[]> {
	const columns = mapped.filter(isColumnParam);
	const scenarios: (Omit<Scenario, "name"> & { name: N })[] = [];

	for (const name of names) {
		const exists = name === "hot" || name === "cold" || columns.some(({ picks }) => picks[name]);

		if (!exists) continue;

		const values = await scenarioValues(tx, name, mapped, columns);

		scenarios.push({ name, params: values.map(({ value }) => value), values });
	}

	return scenarios;
}

function isColumnParam(param: MappedParam): param is ColumnParam {
	return "picks" in param;
}

async function scenarioValues(
	tx: Tx,
	name: keyof ScenarioPicks,
	mapped: MappedParam[],
	columns: ColumnParam[],
): Promise<ParamValue[]> {
	const picked = await valuesOfOneRow(tx, name, columns);
	const values: ParamValue[] = [];

	for (const param of mapped)
		if (isColumnParam(param))
			values.push(await paramValue(tx, param, picked.get(param.match.param) ?? param.picks.hot));
		else values.push(name === "cold" ? param.fixed.cold : param.fixed.hot);

	return values;
}

async function mapParams(tx: Tx, sql: string, paramCount: number, tenantColumns: string[]): Promise<MappedParam[]> {
	const { matches, tables, clauses } = matchParams(sql);
	const written = writtenParams(sql);
	const around = queryTables(sql);
	const known = await writtenValues(tx, sql);
	const types = matches.length < paramCount ? await parameterTypes(tx, sql) : [];
	const unmapped: string[] = [];
	const mapped: MappedParam[] = [];

	for (let param = 1; param <= paramCount; param += 1) {
		const match = matches.find((candidate) => candidate.param === param);
		const type = types[param - 1] ?? "unknown";
		const fixed = known.get(param);
		const value = fixed
			? { param, fixed }
			: match
				? await mapColumnParam(tx, match, [tables, around.get(param) ?? new Map()], tenantColumns)
				: await mapLiteralParam(tx, { param, clause: clauses.get(param), type, written: written.has(param) });

		if ("unmapped" in value) unmapped.push(value.unmapped);
		else mapped.push(value);
	}

	if (unmapped.length > 0)
		throw new UsageError(
			`cannot derive parameters from statistics: ${unmapped.join("; ")}. Pass --params '[...]' (patterns: col = $n, <, <=, >, >=, LIKE, IN ($n, ...), = ANY($n), LIMIT $n, OFFSET $n, boolean and json literals; in a write SET col = $n and VALUES ($n, ...)).`,
		);

	return mapped;
}

async function parameterTypes(tx: Tx, sql: string): Promise<string[]> {
	await tx.command(`PREPARE ${TYPES_STATEMENT} AS ${sql}`);

	return deallocating(tx, TYPES_STATEMENT, async () => {
		const [row] = await tx.rows(
			`SELECT parameter_types::text[] AS types FROM pg_prepared_statements WHERE name = '${TYPES_STATEMENT}'`,
		);

		return row ? strList(row, "types") : [];
	});
}

interface LiteralParam {
	param: number;
	clause: RowClause | undefined;
	type: string;
	written: boolean;
}

type Unmapped = { unmapped: string };

async function mapLiteralParam(
	tx: Tx,
	{ param, clause, type, written }: LiteralParam,
): Promise<MappedParam | Unmapped> {
	const picked = literalValue(clause, type) ?? (written ? writtenLiteral(type) : undefined);

	if (!picked) return { unmapped: `$${param} (${type}) is not compared with a column` };

	const value = await literalParamValue(tx, param, clause ?? "literal", type, picked);

	return { param, fixed: { hot: value, cold: value } };
}

async function mapColumnParam(
	tx: Tx,
	match: ParamMatch,
	[tables, around]: [Map<string, TableRef>, Map<string, TableRef>],
	tenantColumns: string[],
): Promise<MappedParam | Unmapped> {
	const { param } = match;
	const column = (await resolveColumn(tx, match.column, tables)) ?? (await resolveColumn(tx, match.column, around));

	if (!column)
		return { unmapped: `$${param} compares ${columnLabel(match.column)}, which no FROM/JOIN table resolves` };

	const statistics = await statisticsOf(tx, column);
	const target = `$${param} (${column.schema}.${column.table}.${column.column})`;
	const table = `${quoteIdentifier(column.schema)}.${quoteIdentifier(column.table)}`;

	if (!statistics) return { unmapped: `${target} has no pg_stats: ANALYZE ${table} or --analyze` };

	const picks = pickStatisticValues(statistics.mcv, statistics.hist);

	if (!picks)
		return { unmapped: `${target} has pg_stats but neither most_common_vals nor histogram_bounds (all NULL?)` };

	const largest = isTenantColumn(tenantColumns, column) ? await largestTenant(tx, column) : undefined;

	return { match, column, picks: largest ? { ...picks, largest_tenant: largest } : picks };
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

async function paramValue(tx: Tx, { match, column }: ColumnParam, picked: PickedValue): Promise<ParamValue> {
	const text = await castText(tx, picked.text, column.type);

	return {
		param: match.param,
		column: `${column.schema}.${column.table}.${column.column}`,
		type: column.type,
		operator: match.operator,
		value: match.shape === "array" ? [text] : text,
		rule: picked.rule,
	};
}

async function literalParamValue(
	tx: Tx,
	param: number,
	operator: string,
	type: string,
	picked: PickedValue,
): Promise<ParamValue> {
	const value = await castText(tx, picked.text, type);

	return { param, column: "", type, operator, value, rule: picked.rule };
}
