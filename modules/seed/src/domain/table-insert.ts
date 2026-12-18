import type { ColumnPlan, PoolKey } from "./column-plan.ts";
import { valueSql } from "./column-type.ts";

export interface TableInsert {
	schema: string;
	name: string;
	rows: number;
	columns: ColumnPlan[];
}

function quoteIdent(name: string): string {
	return `"${name.replaceAll('"', '""')}"`;
}

function quoteLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

export function insertSql(table: TableInsert): string {
	const target = `${quoteIdent(table.schema)}.${quoteIdent(table.name)}`;
	const names = table.columns.map(({ name }) => quoteIdent(name)).join(", ");
	const positions = table.columns.flatMap((column, index) =>
		needsPosition(column) ? [`${positionSql(column, table.rows)} AS j${index}`] : [],
	);
	const values = table.columns.map((column, index) => `\t${columnSql(column, index, table.rows)}`);

	return [
		`INSERT INTO ${target} (${names}) OVERRIDING SYSTEM VALUE`,
		"SELECT",
		values.join(",\n"),
		"FROM (",
		`\tSELECT ${["p.i", ...positions].join(", ")}`,
		`\tFROM generate_series(1::bigint, ${table.rows}) AS p(i)`,
		") AS p;",
	].join("\n");
}

function needsPosition({ nullRows, key }: ColumnPlan): boolean {
	return nullRows > 0 || key.shape === "pool";
}

function positionSql({ placement }: ColumnPlan, rows: number): string {
	return `((p.i - 1) * ${placement.multiplier} + ${placement.offset}) % ${rows}`;
}

function columnSql(column: ColumnPlan, index: number, rows: number): string {
	const value = valueExpression(column, index, rows);

	if (column.nullRows === 0) return value;

	return `CASE WHEN p.j${index} < ${column.nullRows} THEN NULL ELSE ${value} END`;
}

function valueExpression(column: ColumnPlan, index: number, rows: number): string {
	const { key, type, kind } = column;

	if (key.shape === "sequence") return valueSql(type, kind, "(p.i - 1)");

	if (key.shape === "ordered") return valueSql(type, kind, orderedKey(key.distinct, key.descending, rows));

	const slot = column.nullRows === 0 ? `p.j${index}` : `(p.j${index} - ${column.nullRows})`;

	if (key.bands.length === 0) return valueSql(type, kind, `(${slot} % ${key.distinct})`);

	return bandedSql(column, key, slot);
}

function orderedKey(distinct: number, descending: boolean, rows: number): string {
	const position = `((p.i - 1) * ${distinct} / ${rows})`;

	return descending ? `(${distinct - 1} - ${position})` : position;
}

function bandedSql(column: ColumnPlan, key: PoolKey, slot: string): string {
	const lastBand = key.bands.length - 1;
	const lastBound = key.bands[lastBand] ?? 0;
	const closed = key.allValuesCommon ? key.bands.slice(0, lastBand) : key.bands;
	const whens = closed.map((bound, band) => `WHEN ${slot} < ${bound} THEN ${bandValue(column, band)}`);
	const rest = key.allValuesCommon
		? bandValue(column, lastBand)
		: valueSql(
				column.type,
				column.kind,
				`(${key.bands.length} + (${slot} - ${lastBound}) % ${key.distinct - key.bands.length})`,
			);

	if (whens.length === 0) return rest;

	return `CASE ${whens.join(" ")} ELSE ${rest} END`;
}

function bandValue(column: ColumnPlan, band: number): string {
	const literal = column.literals[band];

	if (literal === undefined) return valueSql(column.type, column.kind, String(band));

	return `${quoteLiteral(literal)}::${column.type}`;
}
