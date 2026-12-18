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
	writtenLiteral,
} from "../domain/param-matching.ts";
import type { TableRef } from "../domain/sql-names.ts";
import { queryTables, writtenParams } from "../domain/written-params.ts";
import { castText, type ParamValue, type ResolvedColumn, resolveColumn, statisticsOf } from "./column-values.ts";
import { writtenValues } from "./written-values.ts";

export interface Scenario {
	name: "hot" | "cold" | "given";
	params: unknown[];
	values: ParamValue[];
}

type MappedParam = { hot: ParamValue; cold: ParamValue; largest: ParamValue | undefined } | { unmapped: string };

export type VerifyScenario = Omit<Scenario, "name"> & { name: Scenario["name"] | "largest_tenant" };

const TYPES_STATEMENT = "khazad_param_types";

interface MappedParams {
	hot: ParamValue[];
	cold: ParamValue[];
	largest: ParamValue[];
	tenant: boolean;
}

export function givenScenario(params: unknown[]): Scenario {
	return { name: "given", params, values: [] };
}

export async function statisticalScenarios(tx: Tx, sql: string, paramCount: number): Promise<Scenario[]> {
	if (paramCount === 0) return [givenScenario([])];

	const mapped = await mapParams(tx, sql, paramCount, []);

	return [scenarioOf("hot", mapped.hot), scenarioOf("cold", mapped.cold)];
}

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
	const { matches, tables, clauses } = matchParams(sql);
	const written = writtenParams(sql);
	const around = queryTables(sql);
	const known = await writtenValues(tx, sql);
	const types = matches.length < paramCount ? await parameterTypes(tx, sql) : [];
	const unmapped: string[] = [];
	const mapped: MappedParams = { hot: [], cold: [], largest: [], tenant: false };

	for (let param = 1; param <= paramCount; param += 1) {
		const match = matches.find((candidate) => candidate.param === param);
		const type = types[param - 1] ?? "unknown";
		const values =
			known.get(param) ??
			(match
				? await mapColumnParam(tx, match, [tables, around.get(param) ?? new Map()], tenantColumns)
				: await mapLiteralParam(tx, { param, clause: clauses.get(param), type, written: written.has(param) }));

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
			`cannot derive parameters from statistics: ${unmapped.join("; ")}. Pass --params '[...]' (patterns: col = $n, <, <=, >, >=, LIKE, IN ($n, ...), = ANY($n), LIMIT $n, OFFSET $n, boolean and json literals; in a write SET col = $n and VALUES ($n, ...)).`,
		);

	return mapped;
}

async function parameterTypes(tx: Tx, sql: string): Promise<string[]> {
	await tx.command(`PREPARE ${TYPES_STATEMENT} AS ${sql}`);

	try {
		const [row] = await tx.rows(
			`SELECT parameter_types::text[] AS types FROM pg_prepared_statements WHERE name = '${TYPES_STATEMENT}'`,
		);

		return row ? strList(row, "types") : [];
	} finally {
		await tx.rows(`DEALLOCATE ${TYPES_STATEMENT}`);
	}
}

interface LiteralParam {
	param: number;
	clause: RowClause | undefined;
	type: string;
	written: boolean;
}

async function mapLiteralParam(tx: Tx, { param, clause, type, written }: LiteralParam): Promise<MappedParam> {
	const picked = literalValue(clause, type) ?? (written ? writtenLiteral(type) : undefined);

	if (!picked) return { unmapped: `$${param} (${type}) is not compared with a column` };

	const value = await literalParamValue(tx, param, clause ?? "literal", type, picked);

	return { hot: value, cold: value, largest: undefined };
}

async function mapColumnParam(
	tx: Tx,
	match: ParamMatch,
	[tables, around]: [Map<string, TableRef>, Map<string, TableRef>],
	tenantColumns: string[],
): Promise<MappedParam> {
	const { param } = match;
	const column = (await resolveColumn(tx, match.column, tables)) ?? (await resolveColumn(tx, match.column, around));

	if (!column)
		return { unmapped: `$${param} compares ${columnLabel(match.column)}, which no FROM/JOIN table resolves` };

	const statistics = await statisticsOf(tx, column);
	const target = `$${param} (${column.schema}.${column.table}.${column.column})`;
	const table = `${quoteIdentifier(column.schema)}.${quoteIdentifier(column.table)}`;

	if (!statistics) return { unmapped: `${target} has no pg_stats: ANALYZE ${table} or --analyze` };

	const picked = pickStatisticValues(statistics.mcv, statistics.hist);

	if (!picked)
		return { unmapped: `${target} has pg_stats but neither most_common_vals nor histogram_bounds (all NULL?)` };

	const largest = isTenantColumn(tenantColumns, column) ? await largestTenant(tx, column) : undefined;

	return {
		hot: await paramValue(tx, match, column, picked.hot),
		cold: await paramValue(tx, match, column, picked.cold),
		largest: largest && (await paramValue(tx, match, column, largest)),
	};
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

async function paramValue(tx: Tx, match: ParamMatch, column: ResolvedColumn, picked: PickedValue): Promise<ParamValue> {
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
