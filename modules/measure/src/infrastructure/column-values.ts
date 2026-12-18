import { optStr, str, strList } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";
import { type ColumnRef, qualifiedName } from "../domain/param-matching.ts";
import type { TableRef } from "../domain/sql-names.ts";

export interface ParamValue {
	param: number;
	column: string;
	type: string;
	operator: string;
	value: unknown;
	rule: string;
}

export interface ResolvedColumn {
	schema: string;
	table: string;
	column: string;
	type: string;
}

export async function resolveColumn(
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

export async function statisticsOf(
	tx: Tx,
	column: Omit<ResolvedColumn, "type">,
): Promise<{ mcv: string[]; hist: string[] } | undefined> {
	const [row] = await tx.rows(
		`SELECT most_common_vals::text::text[] AS mcv, histogram_bounds::text::text[] AS hist
		 FROM pg_stats WHERE schemaname = $1 AND tablename = $2 AND attname = $3 ORDER BY inherited DESC LIMIT 1`,
		[column.schema, column.table, column.column],
	);

	return row ? { mcv: strList(row, "mcv"), hist: strList(row, "hist") } : undefined;
}

export async function castText(tx: Tx, text: string, type: string): Promise<string> {
	const [row] = await tx.rows(`SELECT ($1::text)::${type}::text AS value`, [text]);

	return row ? (optStr(row, "value") ?? text) : text;
}
