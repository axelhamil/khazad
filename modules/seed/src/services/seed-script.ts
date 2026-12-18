import type { StatsSnapshot } from "@packages/contract/stats-snapshot";
import { type ColumnPlan, planColumn } from "../domain/column-plan.ts";
import { insertSql, type TableInsert } from "../domain/table-insert.ts";
import { orderByForeignKeys } from "../domain/table-order.ts";

export const SEED_GENERATOR_VERSION = 1;

export type SnapshotTable = StatsSnapshot["tables"][number];

export interface SeedInput {
	tables: SnapshotTable[];
	seed: string;
	scale: number;
}

export interface SeedScript {
	script: string;
	tables: { table: string; rows: number }[];
	warnings: string[];
}

function tableKey(schema: string, name: string): string {
	return `${schema}.${name}`;
}

function scaledRows(table: SnapshotTable, scale: number): number {
	return Math.max(1, Math.round(table.rows * scale));
}

export function buildSeedScript(input: SeedInput): SeedScript {
	const warnings: string[] = [];
	const usable = input.tables.filter((table) => usableTable(table, warnings));
	const rowsByTable = new Map(
		usable.map((table) => [tableKey(table.schema, table.name), scaledRows(table, input.scale)]),
	);
	const order = orderByForeignKeys(
		usable.map((table) => ({
			key: tableKey(table.schema, table.name),
			references: table.foreignKeys.map((fk) => tableKey(fk.refSchema, fk.refTable)),
		})),
	);

	for (const key of order.cyclic)
		warnings.push(`${key} is in a foreign key cycle: its constraints may fail, seed it by hand.`);

	const inserts = [...order.ordered, ...order.cyclic].flatMap((key) => {
		const table = usable.find((candidate) => tableKey(candidate.schema, candidate.name) === key);

		return table ? [insertOf(table, input, rowsByTable, warnings)] : [];
	});

	return { script: scriptText(inserts, input, warnings), tables: inserts.map(summaryOf), warnings };
}

function usableTable(table: SnapshotTable, warnings: string[]): boolean {
	if (table.rows > 0) return true;

	warnings.push(`${tableKey(table.schema, table.name)} has no row estimate (never analyzed or empty): skipped.`);

	return false;
}

function insertOf(
	table: SnapshotTable,
	input: SeedInput,
	rowsByTable: Map<string, number>,
	warnings: string[],
): TableInsert {
	const key = tableKey(table.schema, table.name);
	const rows = rowsByTable.get(key) ?? 1;
	const references = referencedRows(table, rowsByTable, warnings);
	const columns = table.columns.flatMap((column): ColumnPlan[] => {
		const plan = planColumn(column, {
			rows,
			seed: input.seed,
			table: key,
			referencedRows: references.get(column.name),
		});

		if (!plan)
			warnings.push(
				`${key}.${column.name} has type ${column.type}, which khazad cannot generate: left to its default.`,
			);

		return plan ? [plan] : [];
	});

	return { schema: table.schema, name: table.name, rows, columns };
}

function referencedRows(
	table: SnapshotTable,
	rowsByTable: Map<string, number>,
	warnings: string[],
): Map<string, number> {
	const child = tableKey(table.schema, table.name);
	const found = new Map<string, number>();

	for (const fk of table.foreignKeys) {
		const parent = tableKey(fk.refSchema, fk.refTable);
		const parentRows = rowsByTable.get(parent);

		if (parentRows === undefined) {
			warnings.push(`${child} references ${parent}, which is not seeded: its rows may fail the constraint.`);
			continue;
		}

		if (fk.columns.length > 1)
			warnings.push(`${child} has a composite foreign key to ${parent}: value pairs may not exist there.`);

		for (const column of fk.columns) found.set(column, parentRows);
	}

	return found;
}

function summaryOf(insert: TableInsert): { table: string; rows: number } {
	return { table: `${insert.schema}.${insert.name}`, rows: insert.rows };
}

function scriptText(inserts: TableInsert[], { seed, scale }: SeedInput, warnings: string[]): string {
	const header = `-- khazad seed generator ${SEED_GENERATOR_VERSION}, seed ${JSON.stringify(seed)}, scale ${scale}, ${inserts.length} tables`;

	const notes = warnings.map((warning) => `-- warning: ${warning.replaceAll("\n", " ")}`);

	return [[header, ...notes].join("\n"), ...inserts.map(insertSql)].join("\n\n").concat("\n");
}
