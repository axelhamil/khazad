import { sqlstateOf } from "@packages/kit/errors";
import { quoteIdentifier } from "@packages/kit/sql-text";
import { optStr, str } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";
import {
	isEquality,
	isLowerBound,
	isUpperBound,
	type ParamMatch,
	type PickedValue,
	type ScenarioPicks,
} from "../domain/param-matching.ts";
import type { ResolvedColumn } from "./column-values.ts";
import { inSavepoint } from "./measure.ts";

const QUERY_CANCELED = "57014";

export interface ColumnParam {
	match: ParamMatch;
	column: ResolvedColumn;
	picks: ScenarioPicks;
}

type Values = Map<number, PickedValue>;

export async function valuesOfOneRow(tx: Tx, scenario: keyof ScenarioPicks, params: ColumnParam[]): Promise<Values> {
	const values: Values = new Map(params.map(({ match, picks }) => [match.param, picks[scenario] ?? picks.hot]));

	for (const group of sameRow(params)) {
		await takeRow(tx, scenario, group, values);
		await openRanges(tx, group, values);
	}

	return values;
}

function sameRow(params: ColumnParam[]): ColumnParam[][] {
	const groups = new Map<string, ColumnParam[]>();

	for (const param of params) {
		const key = rowKey(param, params);

		groups.set(key, [...(groups.get(key) ?? []), param]);
	}

	return [...groups.values()];
}

function rowKey({ match, column }: ColumnParam, params: ColumnParam[]): string {
	const table = tableOf(column);
	const aliases = new Set(
		params.filter((param) => tableOf(param.column) === table).flatMap((param) => param.match.column.qualifier ?? []),
	);

	return aliases.size > 1 ? `${table} ${match.column.qualifier}` : table;
}

async function takeRow(tx: Tx, scenario: keyof ScenarioPicks, group: ColumnParam[], values: Values): Promise<void> {
	const columns = [...new Set(group.map(({ column }) => column.column))];
	const anchor = anchorOf(scenario, group);
	const anchored = anchor && values.get(anchor.match.param);

	if (!anchored || columns.length < 2) return;

	const row = await unlessTimeout(tx, () =>
		middleRow(tx, { columns, group, anchor: anchor.column, value: anchored.text }),
	);

	if (!row) return;

	for (const { match, column } of group) {
		const text = row.get(column.column);

		if (text === undefined || column.column === anchor.column.column) continue;

		const rule = `the same row of ${column.table}, the middle one for ${anchor.column.column} = ${anchored.rule}`;

		values.set(match.param, { text, rule });
	}
}

function anchorOf(scenario: keyof ScenarioPicks, group: ColumnParam[]): ColumnParam | undefined {
	const own = group.filter(({ picks }) => picks[scenario]);
	const candidates = own.length > 0 ? own : group;

	return candidates.find(({ match }) => isEquality(match.operator)) ?? candidates[0];
}

async function unlessTimeout<T>(tx: Tx, work: () => Promise<T>): Promise<T | undefined> {
	try {
		return await inSavepoint(tx, "khazad_row", work);
	} catch (error) {
		if (sqlstateOf(error) === QUERY_CANCELED) return undefined;

		throw error;
	}
}

interface WantedRow {
	columns: string[];
	group: ColumnParam[];
	anchor: ResolvedColumn;
	value: string;
}

async function middleRow(
	tx: Tx,
	{ columns, group, anchor, value }: WantedRow,
): Promise<Map<string, string> | undefined> {
	const names = columns.map(quoteIdentifier);
	const ranges = group
		.filter(({ match }) => isLowerBound(match.operator) || isUpperBound(match.operator))
		.map(({ column }) => quoteIdentifier(column.column));
	const order = [...new Set([...ranges, ...names.map((name) => `${name}::text`)])];
	const matching = `FROM ${tableOf(anchor)}
		 WHERE ${quoteIdentifier(anchor.column)} = ($1::text)::${anchor.type} AND ${names.map((name) => `${name} IS NOT NULL`).join(" AND ")}`;
	const [row] = await tx.rows(
		`SELECT ${names.map((name, index) => `${name}::text AS c${index}`).join(", ")} ${matching}
		 ORDER BY ${order.join(", ")} LIMIT 1 OFFSET (SELECT (count(*) - 1) / 2 ${matching})`,
		[value],
	);

	return row && new Map(columns.map((name, index) => [name, str(row, `c${index}`)]));
}

async function openRanges(tx: Tx, group: ColumnParam[], values: Values): Promise<void> {
	for (const { match, column } of group) {
		const lower = isUpperBound(match.operator) ? lowerBoundOn(column, group) : undefined;
		const from = lower && values.get(lower.match.param);
		const to = from && (await nextValue(tx, column, from.text));

		if (to !== undefined)
			values.set(match.param, { text: to, rule: `one histogram bucket above $${lower?.match.param}` });
	}
}

function lowerBoundOn(column: ResolvedColumn, group: ColumnParam[]): ColumnParam | undefined {
	return group.find((param) => param.column.column === column.column && isLowerBound(param.match.operator));
}

async function nextValue(tx: Tx, column: ResolvedColumn, from: string): Promise<string | undefined> {
	const name = quoteIdentifier(column.column);
	const [row] = await tx.rows(
		`SELECT coalesce(
		   (SELECT bound FROM pg_stats s, unnest(s.histogram_bounds::text::${column.type}[]) bound
		    WHERE s.schemaname = $2 AND s.tablename = $3 AND s.attname = $4 AND bound > ($1::text)::${column.type}
		    ORDER BY bound LIMIT 1),
		   (SELECT ${name} FROM ${tableOf(column)} WHERE ${name} IS NOT NULL ORDER BY ${name} DESC LIMIT 1)
		 )::text AS value`,
		[from, column.schema, column.table, column.column],
	);

	return row ? optStr(row, "value") : undefined;
}

function tableOf({ schema, table }: ResolvedColumn): string {
	return `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
}
