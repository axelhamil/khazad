import { quoteIdentifier } from "@packages/kit/sql-text";
import type { Action, ColumnDef, TableRef } from "./statement.ts";

type AddConstraint = Extract<Action, { type: "add_constraint" }>;

const OUTSIDE_MIGRATOR =
	"-- run it as its own step outside the drizzle-kit migrator: it wraps pending migrations in one transaction, where CONCURRENTLY fails";

export function saferRewrite(action: Action, table: TableRef): string[] {
	switch (action.type) {
		case "create_index":
			return [`${action.concurrentSql};`, OUTSIDE_MIGRATOR];
		case "add_column":
			return addColumnSteps(action.column, table);
		case "alter_type":
			return typeChangeSteps(action.column, action.typeSql, table);
		case "set_not_null":
			return notNullSteps(action.column, table);
		case "add_constraint":
			return constraintSteps(action, table);
		default:
			return [];
	}
}

function addColumnSteps(column: ColumnDef, table: TableRef): string[] {
	const name = quoteIdentifier(column.name);
	const add = `ALTER TABLE ${table.sql} ADD COLUMN ${name} ${plainType(column.typeSql)};`;

	if (column.generated === "stored")
		return [
			add,
			`-- backfill ${name} in batches and keep it in sync with a trigger, or on PostgreSQL 18+ declare it virtual (no STORED)`,
		];

	if (column.generated === "identity" || column.defaultSql === undefined)
		return [add, `-- backfill ${name} in batches, then attach the sequence or identity to the filled column`];

	return [
		add,
		`ALTER TABLE ${table.sql} ALTER COLUMN ${name} SET DEFAULT ${column.defaultSql};`,
		`-- backfill existing rows in batches: UPDATE ${table.sql} SET ${name} = ${column.defaultSql} WHERE ${name} IS NULL AND <key range>;`,
	];
}

function plainType(typeSql: string): string {
	const serial: Record<string, string> = { serial: "integer", smallserial: "smallint", bigserial: "bigint" };

	return serial[typeSql.toLowerCase().replace(/[248]$/, "")] ?? typeSql;
}

function typeChangeSteps(column: string, typeSql: string, table: TableRef): string[] {
	const name = quoteIdentifier(column);
	const next = quoteIdentifier(`${column}_new`);

	return [
		`ALTER TABLE ${table.sql} ADD COLUMN ${next} ${typeSql};`,
		`-- backfill ${next} in batches and keep it in sync with a trigger until the switch`,
		`-- then in one short transaction: ALTER TABLE ${table.sql} DROP COLUMN ${name}; ALTER TABLE ${table.sql} RENAME COLUMN ${next} TO ${name};`,
	];
}

function notNullSteps(column: string, table: TableRef): string[] {
	const name = quoteIdentifier(column);
	const check = quoteIdentifier(`${bareName(table)}_${column}_not_null`);

	return [
		`ALTER TABLE ${table.sql} ADD CONSTRAINT ${check} CHECK (${name} IS NOT NULL) NOT VALID;`,
		`ALTER TABLE ${table.sql} VALIDATE CONSTRAINT ${check};`,
		`ALTER TABLE ${table.sql} ALTER COLUMN ${name} SET NOT NULL;`,
		`ALTER TABLE ${table.sql} DROP CONSTRAINT ${check};`,
	];
}

function constraintSteps(action: AddConstraint, table: TableRef): string[] {
	const name = quoteIdentifier(action.name ?? `${bareName(table)}_key`);

	if (action.constraint === "unique" || action.constraint === "primary_key") {
		const keyword = action.constraint === "unique" ? "UNIQUE" : "PRIMARY KEY";

		return [
			`CREATE UNIQUE INDEX CONCURRENTLY ${name} ON ${table.sql} ${action.columnsSql ?? "(<columns>)"};`,
			OUTSIDE_MIGRATOR,
			`ALTER TABLE ${table.sql} ADD CONSTRAINT ${name} ${keyword} USING INDEX ${name};`,
		];
	}

	return [
		`ALTER TABLE ${table.sql} ADD ${action.sql} NOT VALID;`,
		"-- in a later migration, under SHARE UPDATE EXCLUSIVE (reads and writes go on):",
		`ALTER TABLE ${table.sql} VALIDATE CONSTRAINT ${name};`,
	];
}

function bareName(table: TableRef): string {
	return table.name.split(".").at(-1) ?? table.name;
}
