import type { RuleId } from "@packages/contract/rule-ids";

export const LOCK_MODES = [
	"AccessShareLock",
	"RowShareLock",
	"RowExclusiveLock",
	"ShareUpdateExclusiveLock",
	"ShareLock",
	"ShareRowExclusiveLock",
	"ExclusiveLock",
	"AccessExclusiveLock",
] as const;

export type LockMode = (typeof LOCK_MODES)[number];

export const CHANGE_KINDS = [
	"create_table",
	"create_index",
	"create_index_concurrently",
	"add_column",
	"add_column_volatile_default",
	"add_column_serial",
	"add_column_identity",
	"add_column_stored_generated",
	"add_column_virtual_generated",
	"alter_type_coercible",
	"alter_type_rewrite",
	"set_not_null",
	"set_not_null_checked",
	"add_check",
	"add_check_not_valid",
	"add_foreign_key",
	"add_foreign_key_not_valid",
	"add_unique",
	"add_unique_using_index",
	"validate_constraint",
] as const;

export type ChangeKind = (typeof CHANGE_KINDS)[number];

export const PG_VERSIONS = { oldest: 13, newest: 19 } as const;

export interface LockEntry {
	kind: ChangeKind;
	setup?: string;
	statement: string;
	lock: LockMode;
	rewrite: boolean;
	scan: boolean;
	since?: number;
	rule?: RuleId;
}

export const TRACE_TABLE = "khazad_trace";

export const TRACE_SETUP = [
	"DROP TABLE IF EXISTS khazad_trace, khazad_trace_parent CASCADE",
	"CREATE TABLE khazad_trace_parent (id int PRIMARY KEY)",
	"INSERT INTO khazad_trace_parent SELECT g FROM generate_series(1, 100) g",
	"CREATE TABLE khazad_trace (id int PRIMARY KEY, a int, parent_id int, v varchar(20), n numeric(10, 2))",
	"INSERT INTO khazad_trace SELECT g, g, 1 + g % 100, 'v', 1 FROM generate_series(1, 1000) g",
];

export const TRACE_TEARDOWN = "DROP TABLE IF EXISTS khazad_trace, khazad_trace_parent CASCADE";

export const LOCK_TABLE: readonly LockEntry[] = [
	{
		kind: "create_index",
		statement: "CREATE INDEX khazad_trace_a_idx ON khazad_trace (a)",
		lock: "ShareLock",
		rewrite: false,
		scan: true,
		rule: "index_not_concurrent",
	},
	{
		kind: "add_column",
		statement: "ALTER TABLE khazad_trace ADD COLUMN status text DEFAULT 'new' NOT NULL",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: false,
	},
	{
		kind: "add_column_volatile_default",
		statement: "ALTER TABLE khazad_trace ADD COLUMN token float8 DEFAULT random()",
		lock: "AccessExclusiveLock",
		rewrite: true,
		scan: true,
		rule: "add_column_rewrite",
	},
	{
		kind: "add_column_serial",
		statement: "ALTER TABLE khazad_trace ADD COLUMN position serial",
		lock: "AccessExclusiveLock",
		rewrite: true,
		scan: true,
		rule: "add_column_rewrite",
	},
	{
		kind: "add_column_identity",
		statement: "ALTER TABLE khazad_trace ADD COLUMN position int GENERATED ALWAYS AS IDENTITY",
		lock: "AccessExclusiveLock",
		rewrite: true,
		scan: true,
		rule: "add_column_rewrite",
	},
	{
		kind: "add_column_stored_generated",
		statement: "ALTER TABLE khazad_trace ADD COLUMN double_a int GENERATED ALWAYS AS (a * 2) STORED",
		lock: "AccessExclusiveLock",
		rewrite: true,
		scan: true,
		rule: "add_column_rewrite",
	},
	{
		kind: "add_column_virtual_generated",
		statement: "ALTER TABLE khazad_trace ADD COLUMN double_a int GENERATED ALWAYS AS (a * 2)",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: false,
		since: 18,
	},
	{
		kind: "alter_type_coercible",
		statement: "ALTER TABLE khazad_trace ALTER COLUMN v SET DATA TYPE varchar(40)",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: false,
	},
	{
		kind: "alter_type_rewrite",
		statement: "ALTER TABLE khazad_trace ALTER COLUMN a SET DATA TYPE bigint",
		lock: "AccessExclusiveLock",
		rewrite: true,
		scan: true,
		rule: "column_type_rewrite",
	},
	{
		kind: "set_not_null",
		statement: "ALTER TABLE khazad_trace ALTER COLUMN a SET NOT NULL",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: true,
		rule: "set_not_null_scan",
	},
	{
		kind: "set_not_null_checked",
		setup: "ALTER TABLE khazad_trace ADD CONSTRAINT khazad_trace_a_not_null CHECK (a IS NOT NULL)",
		statement: "ALTER TABLE khazad_trace ALTER COLUMN a SET NOT NULL",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: false,
	},
	{
		kind: "add_check",
		statement: "ALTER TABLE khazad_trace ADD CONSTRAINT khazad_trace_a_positive CHECK (a > 0)",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: true,
		rule: "constraint_not_valid_missing",
	},
	{
		kind: "add_check_not_valid",
		statement: "ALTER TABLE khazad_trace ADD CONSTRAINT khazad_trace_a_positive CHECK (a > 0) NOT VALID",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: false,
	},
	{
		kind: "add_foreign_key",
		statement:
			"ALTER TABLE khazad_trace ADD CONSTRAINT khazad_trace_parent_fk FOREIGN KEY (parent_id) REFERENCES khazad_trace_parent (id)",
		lock: "ShareRowExclusiveLock",
		rewrite: false,
		scan: true,
		rule: "constraint_not_valid_missing",
	},
	{
		kind: "add_foreign_key_not_valid",
		statement:
			"ALTER TABLE khazad_trace ADD CONSTRAINT khazad_trace_parent_fk FOREIGN KEY (parent_id) REFERENCES khazad_trace_parent (id) NOT VALID",
		lock: "ShareRowExclusiveLock",
		rewrite: false,
		scan: false,
	},
	{
		kind: "add_unique",
		statement: "ALTER TABLE khazad_trace ADD CONSTRAINT khazad_trace_a_key UNIQUE (a)",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: true,
		rule: "unique_constraint_lock",
	},
	{
		kind: "add_unique_using_index",
		setup: "CREATE UNIQUE INDEX khazad_trace_a_key ON khazad_trace (a)",
		statement: "ALTER TABLE khazad_trace ADD CONSTRAINT khazad_trace_a_key UNIQUE USING INDEX khazad_trace_a_key",
		lock: "AccessExclusiveLock",
		rewrite: false,
		scan: false,
	},
	{
		kind: "validate_constraint",
		setup: "ALTER TABLE khazad_trace ADD CONSTRAINT khazad_trace_a_positive CHECK (a > 0) NOT VALID",
		statement: "ALTER TABLE khazad_trace VALIDATE CONSTRAINT khazad_trace_a_positive",
		lock: "ShareUpdateExclusiveLock",
		rewrite: false,
		scan: true,
	},
];

export function lockEntry(kind: ChangeKind, version: number): LockEntry | undefined {
	return LOCK_TABLE.find((entry) => entry.kind === kind && (entry.since ?? PG_VERSIONS.oldest) <= version);
}

export function blocksWrites(lock: LockMode): boolean {
	return LOCK_MODES.indexOf(lock) >= LOCK_MODES.indexOf("ShareLock");
}

export function strongestLock(modes: readonly LockMode[]): LockMode | undefined {
	return [...modes].sort((a, b) => LOCK_MODES.indexOf(b) - LOCK_MODES.indexOf(a))[0];
}
