import type { RuleId } from "@packages/contract/rule-ids";
import { isBinaryCoercible, normalizeType } from "./column-type.ts";
import { type ChangeKind, type LockEntry, type LockMode, lockEntry } from "./lock-table.ts";
import { saferRewrite } from "./safer-rewrite.ts";
import { reviewSecurity } from "./security-review.ts";
import { type Action, type ColumnDef, parseStatements, type Statement, type TableRef } from "./statement.ts";

export interface MigrationSource {
	file: string;
	sql: string;
}

interface ReviewedChange {
	line: number;
	sql: string;
	table: string | null;
	kind: ChangeKind | null;
	lock: LockMode | null;
	rewrite: boolean | null;
	scan: boolean | null;
	newTable: boolean;
	fix: string[];
}

export interface MigrationFinding {
	rule: RuleId;
	node: string;
	hint: string;
	file: string;
	line: number;
}

export interface MigrationReview {
	migrations: { file: string; changes: ReviewedChange[] }[];
	findings: MigrationFinding[];
}

interface SchemaMemory {
	columnTypes: Map<string, string>;
	pendingChecks: Map<string, string>;
	checkedColumns: Set<string>;
}

const SERIAL_TYPES = new Set(["serial", "serial4", "bigserial", "serial8", "smallserial", "serial2"]);

const ADVICE: Partial<Record<RuleId, string>> = {
	index_not_concurrent: "build it with CREATE INDEX CONCURRENTLY, outside the drizzle-kit migrator transaction",
	add_column_rewrite: "add the column without its default or generated expression, then backfill it in batches",
	column_type_rewrite: "add a column of the new type, backfill it in batches, then swap the columns",
	set_not_null_scan: "validate a CHECK (column IS NOT NULL) added NOT VALID first: SET NOT NULL then skips the scan",
	constraint_not_valid_missing: "add it NOT VALID, then VALIDATE CONSTRAINT in a later migration",
	unique_constraint_lock: "CREATE UNIQUE INDEX CONCURRENTLY, then ADD CONSTRAINT ... USING INDEX",
};

export function reviewMigrations(sources: readonly MigrationSource[], version: number): MigrationReview {
	const memory: SchemaMemory = { columnTypes: new Map(), pendingChecks: new Map(), checkedColumns: new Set() };
	const reviews = sources.map((source) => {
		const statements = parseStatements(source.sql);

		return {
			file: source.file,
			changes: reviewFile(source.file, statements, memory, version),
			security: reviewSecurity(statements).map((flag) => ({ ...flag, file: source.file })),
		};
	});

	return {
		migrations: reviews.map(({ file, changes }) => ({ file, changes: changes.map(({ change }) => change) })),
		findings: reviews.flatMap(fileFindings),
	};
}

interface FileReview {
	changes: Reviewed[];
	security: MigrationFinding[];
}

function fileFindings({ changes, security }: FileReview): MigrationFinding[] {
	const locks = changes.flatMap(({ finding }) => finding ?? []);

	return [...locks, ...security].sort((left, right) => left.line - right.line);
}

interface Reviewed {
	change: ReviewedChange;
	finding?: MigrationFinding;
}

function reviewFile(file: string, statements: Statement[], memory: SchemaMemory, version: number): Reviewed[] {
	const created = new Set<string>();

	return statements.flatMap((statement) =>
		statement.actions.map((action) => {
			const kind = classify(action, statement.table, memory);

			remember(action, statement.table, memory, created);

			return review({ file, statement, action, kind, created, version });
		}),
	);
}

interface ReviewInput {
	file: string;
	statement: Statement;
	action: Action;
	kind: ChangeKind | null;
	created: Set<string>;
	version: number;
}

function review({ file, statement, action, kind, created, version }: ReviewInput): Reviewed {
	const table = statement.table;
	const entry = kind ? lockEntry(kind, version) : undefined;
	const newTable = table !== undefined && created.has(table.name) && kind !== "create_table";
	const rule = newTable ? undefined : entry?.rule;
	const change: ReviewedChange = {
		line: statement.line,
		sql: statement.sql,
		table: table?.name ?? null,
		kind,
		lock: entry?.lock ?? null,
		rewrite: entry?.rewrite ?? null,
		scan: entry?.scan ?? null,
		newTable,
		fix: [],
	};

	if (!rule || !entry || !table || !kind) return { change };

	return {
		change: { ...change, fix: saferRewrite(action, table) },
		finding: { rule, node: kind, hint: hintOf(entry, table.name, rule), file, line: statement.line },
	};
}

function hintOf(entry: LockEntry, table: string, rule: RuleId): string {
	const work = entry.rewrite ? "rewrites every row" : "reads every row";
	const waiters = entry.lock === "AccessExclusiveLock" ? "reads and writes" : "writes";

	return `${entry.lock} on ${table} while it ${work}: ${waiters} wait until it ends; ${ADVICE[rule] ?? ""}`;
}

function classify(action: Action, table: TableRef | undefined, memory: SchemaMemory): ChangeKind | null {
	switch (action.type) {
		case "create_table":
			return "create_table";
		case "create_index":
			return action.concurrently ? "create_index_concurrently" : "create_index";
		case "add_column":
			return addColumnKind(action.column);
		case "alter_type": {
			const before = memory.columnTypes.get(columnKey(table, action.column));

			return !action.using && isBinaryCoercible(before, action.typeSql) ? "alter_type_coercible" : "alter_type_rewrite";
		}
		case "set_not_null":
			return memory.checkedColumns.has(columnKey(table, action.column)) ? "set_not_null_checked" : "set_not_null";
		case "add_constraint":
			return constraintKind(action);
		case "validate_constraint":
			return "validate_constraint";
		default:
			return null;
	}
}

function addColumnKind(column: ColumnDef): ChangeKind {
	if (column.generated === "identity") return "add_column_identity";

	if (column.generated === "stored") return "add_column_stored_generated";

	if (column.generated === "virtual") return "add_column_virtual_generated";

	if (SERIAL_TYPES.has(normalizeType(column.typeSql))) return "add_column_serial";

	return column.volatileDefault ? "add_column_volatile_default" : "add_column";
}

function constraintKind(action: Extract<Action, { type: "add_constraint" }>): ChangeKind | null {
	switch (action.constraint) {
		case "check":
			return action.notValid ? "add_check_not_valid" : "add_check";
		case "foreign_key":
			return action.notValid ? "add_foreign_key_not_valid" : "add_foreign_key";
		case "unique":
		case "primary_key":
			return action.usingIndex ? "add_unique_using_index" : "add_unique";
		default:
			return null;
	}
}

function remember(action: Action, table: TableRef | undefined, memory: SchemaMemory, created: Set<string>): void {
	if (!table) return;

	if (action.type === "create_table") {
		created.add(table.name);

		for (const column of action.columns)
			memory.columnTypes.set(columnKey(table, column.name), normalizeType(column.typeSql));
	}

	if (action.type === "add_column")
		memory.columnTypes.set(columnKey(table, action.column.name), normalizeType(action.column.typeSql));

	if (action.type === "alter_type")
		memory.columnTypes.set(columnKey(table, action.column), normalizeType(action.typeSql));

	if (action.type === "add_constraint") rememberCheck(action, table, memory);

	if (action.type === "validate_constraint") {
		const column = memory.pendingChecks.get(`${table.name}.${action.name}`);

		if (column !== undefined) memory.checkedColumns.add(columnKey(table, column));
	}
}

function rememberCheck(
	action: Extract<Action, { type: "add_constraint" }>,
	table: TableRef,
	memory: SchemaMemory,
): void {
	if (action.notNullColumn === undefined) return;

	if (!action.notValid) {
		memory.checkedColumns.add(columnKey(table, action.notNullColumn));

		return;
	}

	if (action.name !== undefined) memory.pendingChecks.set(`${table.name}.${action.name}`, action.notNullColumn);
}

function columnKey(table: TableRef | undefined, column: string): string {
	return `${table?.name ?? ""}.${column}`;
}
