import { quoteIdentifier } from "@packages/kit/sql-text";
import { compareText, optStr, str, strList } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";
import {
	type ParamMatch,
	type PickedValue,
	pickStatisticValues,
	qualifiedName,
	writtenLiteral,
} from "../domain/param-matching.ts";
import type { TableRef } from "../domain/sql-names.ts";
import { type TargetRow, targetRows, type WrittenParam, writtenParams } from "../domain/written-params.ts";
import { castText, type ParamValue, statisticsOf } from "./column-values.ts";

interface TargetColumn {
	name: string;
	type: string;
	nullable: boolean;
	parent: { table: string; column: string } | undefined;
}

interface Target {
	schema: string;
	table: string;
	label: string;
	columns: TargetColumn[];
	uniques: { columns: string[]; plain: boolean }[];
}

interface WrittenValue {
	text: string | undefined;
	rule: string;
}

interface Assignment {
	param: number;
	column: TargetColumn;
	tuple: number;
	written: WrittenParam;
}

type ScenarioValues = { hot: ParamValue; cold: ParamValue; largest: undefined };

const FRESH: [RegExp, (column: string, nth: number) => string][] = [
	[/^(smallint|integer|bigint|numeric)/, (column, nth) => `coalesce(max(${column}), 0) + ${nth}`],
	[/^(date|timestamp)/, (column, nth) => `coalesce(max(${column}), '2000-01-01') + interval '${nth} day'`],
	[/^(text|character|citext)/, (column, nth) => `coalesce(max(${column}::text), 'khazad') || '${nth}'`],
	[/^uuid$/, (_, nth) => `md5('khazad ${nth}')::uuid`],
];

export async function writtenValues(tx: Tx, sql: string): Promise<Map<number, ScenarioValues>> {
	const values = new Map<number, ScenarioValues>();
	const written = [...writtenParams(sql)].filter(([, { bare }]) => bare);

	for (const group of sameTuple(written)) await assignTuple(tx, group, values);

	for (const row of targetRows(sql)) await assignRow(tx, row, values);

	return values;
}

function sameTuple(written: [number, WrittenParam][]): [number, WrittenParam][][] {
	const groups = new Map<string, [number, WrittenParam][]>();

	for (const entry of written) {
		const [, { table, tuple, keys }] = entry;
		const key = `${qualifiedName(table)} ${tuple} ${keys}`;

		groups.set(key, [...(groups.get(key) ?? []), entry]);
	}

	return [...groups.values()];
}

async function assignTuple(
	tx: Tx,
	group: [number, WrittenParam][],
	values: Map<number, ScenarioValues>,
): Promise<void> {
	const [first] = group;
	const target = first && (await readTarget(tx, first[1].table));

	if (!target) return;

	const assignments = group.flatMap(([param, written]): Assignment[] => {
		const column = written.position
			? target.columns[written.position - 1]
			: target.columns.find(({ name }) => name === written.column);

		return column ? [{ param, column, tuple: written.tuple, written }] : [];
	});
	const bound = assignments.map(({ column }) => column);
	const fresh = freshColumns(target, bound);
	const existing = await existingRow(tx, target, uniqueAmong(target, bound), first[1].tuple);

	for (const assignment of assignments) {
		const picked = await assignedValue(tx, target, assignment, { fresh, existing });

		if (picked) values.set(assignment.param, await scenarioValues(tx, target, assignment, picked));
	}
}

async function assignedValue(
	tx: Tx,
	target: Target,
	{ column, tuple, written }: Assignment,
	keys: { fresh: string[]; existing: Map<string, WrittenValue> },
): Promise<{ hot: WrittenValue; cold: WrittenValue } | undefined> {
	const same = keys.existing.get(column.name);
	const free = keys.fresh.includes(column.name) ? await freshValue(tx, target, column, tuple) : undefined;

	if (written.keys === "existing" && same) return { hot: same, cold: same };

	const other = free ? { hot: free, cold: free } : await usualValue(tx, target, column);

	return written.keys === "existing then fresh" && same && other ? { hot: same, cold: other.cold } : other;
}

function freshColumns(target: Target, bound: TargetColumn[]): string[] {
	const chosen: string[] = [];

	for (const { columns } of target.uniques) {
		const keys = columns.flatMap((name) => bound.find((column) => column.name === name) ?? []);

		if (keys.some(({ name }) => chosen.includes(name))) continue;

		const free =
			keys.find((column) => !column.parent && freshExpression(column)) ?? keys.findLast(({ parent }) => parent);

		if (free) chosen.push(free.name);
	}

	return chosen;
}

function freshExpression({ type }: TargetColumn): ((column: string, nth: number) => string) | undefined {
	return FRESH.find(([pattern]) => pattern.test(type))?.[1];
}

async function freshValue(
	tx: Tx,
	target: Target,
	column: TargetColumn,
	tuple: number,
): Promise<WrittenValue | undefined> {
	if (column.parent) return parentValue(tx, target, column, tuple);

	const expression = freshExpression(column)?.(quoteIdentifier(column.name), tuple + 1);
	const [row] = await tx.rows(`SELECT (${expression})::text AS value FROM ${target.label}`);

	return row ? { text: str(row, "value"), rule: `a new key: no row has this ${column.name}` } : undefined;
}

async function parentValue(
	tx: Tx,
	target: Target,
	{ name, parent }: TargetColumn,
	unused: number | undefined,
): Promise<WrittenValue | undefined> {
	if (!parent) return undefined;

	const free = `WHERE NOT EXISTS (SELECT 1 FROM ${target.label} c WHERE c.${quoteIdentifier(name)} = p.${parent.column})`;
	const [row] = await tx.rows(
		`SELECT p.${parent.column}::text AS value FROM ${parent.table} p ${unused === undefined ? "" : free}
		 ORDER BY p.${parent.column} LIMIT 1 OFFSET ${unused ?? 0}`,
	);

	return row
		? { text: str(row, "value"), rule: `a row of ${parent.table}${unused === undefined ? "" : " not referenced yet"}` }
		: undefined;
}

async function usualValue(
	tx: Tx,
	target: Target,
	column: TargetColumn,
): Promise<{ hot: WrittenValue; cold: WrittenValue } | undefined> {
	const statistics = await statisticsOf(tx, { schema: target.schema, table: target.table, column: column.name });
	const picked = statistics && pickStatisticValues(statistics.mcv, statistics.hist);

	if (picked) return { hot: writtenStatistic(picked.cold), cold: writtenStatistic(picked.hot) };

	const only =
		statistics && column.nullable
			? { text: undefined, rule: `${column.name} is NULL in every row` }
			: ((await parentValue(tx, target, column, undefined)) ?? writtenLiteral(column.type));

	return only && { hot: only, cold: only };
}

function writtenStatistic({ text, rule }: PickedValue): WrittenValue {
	return { text, rule: `${rule}, written` };
}

async function assignRow(tx: Tx, row: TargetRow, values: Map<number, ScenarioValues>): Promise<void> {
	const target = await readTarget(tx, row.table);

	if (!target) return;

	const params = row.params.flatMap(({ match, nth }) => {
		const column = target.columns.find(({ name }) => name === match.column.column);

		return column ? [{ match, nth, column }] : [];
	});
	const compared = params.map(({ column }) => column.name);
	const key = target.uniques.find(({ columns, plain }) => plain && columns.every((name) => compared.includes(name)));

	if (!key) return;

	const unreferenced = row.deletes ? await withoutRestrictingChildren(tx, target) : [];

	for (const { match, nth, column } of params) {
		const value = (order: "ASC" | "DESC") => keyedValue(tx, { target, key, column, order, nth, unreferenced });
		const [hot, cold] = [await value("ASC"), await value("DESC")];

		if (hot && cold)
			values.set(match.param, await scenarioValues(tx, target, { param: match.param, column, match }, { hot, cold }));
	}
}

interface KeyedValue {
	target: Target;
	key: { columns: string[] };
	column: TargetColumn;
	order: "ASC" | "DESC";
	nth: number;
	unreferenced: string[];
}

async function keyedValue(
	tx: Tx,
	{ target, key, column, order, nth, unreferenced }: KeyedValue,
): Promise<WrittenValue | undefined> {
	const keys = key.columns.map((name) => `t.${quoteIdentifier(name)}`);
	const conditions = [...new Set([...keys, `t.${quoteIdentifier(column.name)}`])].map((name) => `${name} IS NOT NULL`);
	const [row] = await tx.rows(
		`SELECT t.${quoteIdentifier(column.name)}::text AS value FROM ${target.label} t
		 WHERE ${[...conditions, ...unreferenced].join(" AND ")}
		 ORDER BY ${keys.map((name) => `${name} ${order}`).join(", ")} LIMIT 1 OFFSET ${nth}`,
	);
	const which = `${order === "ASC" ? "first" : "last"} row by ${key.columns.join(", ")}`;

	return row
		? { text: str(row, "value"), rule: unreferenced.length > 0 ? `${which} that no foreign key keeps` : which }
		: undefined;
}

async function withoutRestrictingChildren(tx: Tx, target: Target): Promise<string[]> {
	const rows = await tx.rows(
		`SELECT k.conrelid::regclass::text AS child,
		        string_agg(format('c.%I = t.%I', ca.attname, pa.attname), ' AND ' ORDER BY u.ord) AS same_key
		 FROM pg_constraint k
		 CROSS JOIN LATERAL unnest(k.conkey, k.confkey) WITH ORDINALITY u(child_attnum, parent_attnum, ord)
		 JOIN pg_attribute ca ON ca.attrelid = k.conrelid AND ca.attnum = u.child_attnum
		 JOIN pg_attribute pa ON pa.attrelid = k.confrelid AND pa.attnum = u.parent_attnum
		 WHERE k.contype = 'f' AND k.confrelid = to_regclass($1) AND k.conparentid = 0 AND k.confdeltype IN ('a', 'r')
		 GROUP BY k.oid ORDER BY 1, 2`,
		[target.label],
	);

	return rows.map((row) => `NOT EXISTS (SELECT 1 FROM ${str(row, "child")} c WHERE ${str(row, "same_key")})`);
}

async function existingRow(tx: Tx, target: Target, columns: string[], nth: number): Promise<Map<string, WrittenValue>> {
	if (columns.length === 0) return new Map();

	const names = columns.map(quoteIdentifier);
	const [row] = await tx.rows(
		`SELECT ${names.map((name, index) => `${name}::text AS c${index}`).join(", ")} FROM ${target.label}
		 WHERE ${names.map((name) => `${name} IS NOT NULL`).join(" AND ")} ORDER BY ${names.join(", ")} LIMIT 1 OFFSET ${nth}`,
	);

	if (!row) return new Map();

	return new Map(
		columns.map((name, index) => [
			name,
			{ text: str(row, `c${index}`), rule: `row ${nth + 1} of ${target.table}: the key exists` },
		]),
	);
}

function uniqueAmong({ uniques }: Target, bound: TargetColumn[]): string[] {
	const names = new Set(uniques.flatMap(({ columns }) => columns));

	return bound
		.map(({ name }) => name)
		.filter((name) => names.has(name))
		.sort(compareText);
}

async function scenarioValues(
	tx: Tx,
	{ schema, table }: Target,
	{ param, column, match }: { param: number; column: TargetColumn; match?: ParamMatch },
	picked: { hot: WrittenValue; cold: WrittenValue },
): Promise<ScenarioValues> {
	const scenarioValue = async ({ text, rule }: WrittenValue): Promise<ParamValue> => {
		const value = text === undefined ? null : await castText(tx, text, column.type);

		return {
			param,
			column: `${schema}.${table}.${column.name}`,
			type: column.type,
			operator: match?.operator ?? "written",
			value: match?.shape === "array" ? [value] : value,
			rule,
		};
	};

	return { hot: await scenarioValue(picked.hot), cold: await scenarioValue(picked.cold), largest: undefined };
}

async function readTarget(tx: Tx, ref: TableRef): Promise<Target | undefined> {
	const label = qualifiedName(ref);
	const [relation] = await tx.rows(
		`SELECT n.nspname AS schema, c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE c.oid = to_regclass($1)`,
		[label],
	);

	if (!relation) return undefined;

	return {
		schema: str(relation, "schema"),
		table: str(relation, "name"),
		label,
		columns: await readTargetColumns(tx, label),
		uniques: await readUniques(tx, label),
	};
}

async function readTargetColumns(tx: Tx, label: string): Promise<TargetColumn[]> {
	const rows = await tx.rows(
		`SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
		        parent.table_name AS parent_table, parent.column_name AS parent_column
		 FROM pg_attribute a
		 LEFT JOIN LATERAL (
		   SELECT k.confrelid::regclass::text AS table_name, quote_ident(p.attname) AS column_name
		   FROM pg_constraint k JOIN pg_attribute p ON p.attrelid = k.confrelid AND p.attnum = k.confkey[1]
		   WHERE k.contype = 'f' AND k.conrelid = a.attrelid AND k.conkey = ARRAY[a.attnum] ORDER BY k.conname LIMIT 1
		 ) parent ON true
		 WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
		[label],
	);

	return rows.map((row) => {
		const table = optStr(row, "parent_table");

		return {
			name: str(row, "name"),
			type: str(row, "type"),
			nullable: row.nullable === true,
			parent: table === undefined ? undefined : { table, column: str(row, "parent_column") },
		};
	});
}

async function readUniques(tx: Tx, label: string): Promise<Target["uniques"]> {
	const rows = await tx.rows(
		`SELECT NOT 0 = ANY (i.indkey::int2[]) AND i.indpred IS NULL AS plain,
		        ARRAY(SELECT a.attname::text FROM unnest(i.indkey::int2[]) WITH ORDINALITY u(attnum, ord)
		              JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = u.attnum
		              WHERE u.ord <= i.indnkeyatts ORDER BY u.ord) AS keys,
		        ARRAY(SELECT DISTINCT a.attname::text FROM pg_depend d
		              JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
		              WHERE d.classid = 'pg_class'::regclass AND d.objid = i.indexrelid AND d.refobjid = i.indrelid
		                AND d.refobjsubid > 0 ORDER BY 1) AS expressions
		 FROM pg_index i WHERE i.indrelid = to_regclass($1) AND i.indisunique AND i.indisvalid
		 ORDER BY i.indisprimary DESC, i.indexrelid`,
		[label],
	);

	return rows.map((row) => ({
		columns: [...new Set([...strList(row, "keys"), ...strList(row, "expressions")])],
		plain: row.plain === true,
	}));
}
