import { join } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { DRIZZLE_FOOTGUN_RULE_IDS, type RuleId } from "@packages/contract/rule-ids";

const EVAL = join(import.meta.dir, "..", "fixtures", "eval");
const DEFECTS_DIR = join(EVAL, "defects");
const MIGRATIONS_DIR = join(EVAL, "migrations");

/** The tables, indexes and planted audit defects, committed once on the eval database. */
export const EVAL_SCHEMA = join(EVAL, "schema.sql");

/** The planted defects of `audit --security` (a role, extensions, grants), committed after `EVAL_SCHEMA` by the bench only. */
export const EVAL_SECURITY = join(EVAL, "security.sql");

/** Deterministic data for `EVAL_SCHEMA`: `setseed(0.42)`, `random()` and `generate_series`; the runner runs `ANALYZE` after it, from a new connection. */
export const EVAL_SEED = join(EVAL, "seed.sql");

const SEEDED = join(EVAL, "seed");

function seededSetup(...names: string[]): string[] {
	return names.flatMap((name) => ["--setup", join(SEEDED, `seeded-orders.${name}.sql`)]);
}

const EVAL_DRIZZLE_APP = join(EVAL, "drizzle-app");
const EVAL_VULNERABLE_DRIZZLE_APP = join(EVAL, "vulnerable-drizzle-app");
const SECURITY_DIR = join(EVAL_DRIZZLE_APP, "src", "security");
const CODE_SECURITY_RULES: RuleId[] = [
	"sql_raw_dynamic",
	"sql_identifier_dynamic",
	"execute_dynamic_string",
	"sql_string_concatenation",
	...DRIZZLE_FOOTGUN_RULE_IDS,
];
function scaleSetups(): string[] {
	return ["10", "100"].flatMap((rows) => ["--scale-setup", join(EVAL, "scale", `users-${rows}.sql`)]);
}

const EVAL_DRIZZLE_SCHEMA = ["--repo", EVAL_DRIZZLE_APP, "--schema", join(EVAL_DRIZZLE_APP, "src", "schema.ts")];
const EVAL_DRIZZLE_RELATIONS = [...EVAL_DRIZZLE_SCHEMA, "--schema", join(EVAL_DRIZZLE_APP, "src", "relations.ts")];
const PRISMA_APP = join(EVAL, "..", "prisma-app");

/** A finding of `rule` whose `node` is `object`: a catalog object of `audit --security` such as `sec.accounts.password`. */
export interface FlaggedObject {
	rule: RuleId;
	object: string;
}

/** How a run lists a flagged object: `rule on object`, the key `flagged` and `notFlagged` are matched by. */
export function objectKey({ rule, object }: FlaggedObject): string {
	return `${rule} on ${object}`;
}

/**
 * One planted defect or control: the khazad command and its arguments, without `--url` and `--json`
 * that the runner adds (paths are absolute, the working directory does not matter), and what the run
 * must show: rule ids present or absent, findings of a rule on a named object present (`flagged`) or
 * absent (`notFlagged`, the control next to the defect), a non-empty audit section, a compare or verify verdict,
 * the verify checks that must fail (`failedChecks`) or must not (`passedChecks`, a failure is a false alarm), an advisor winner whose key columns are exactly
 * `winnerColumns` and whose verdict is `keep`, no advisor winner (`noWinner`), a finding of `location.rule` at
 * `location.file` (absolute) and `location.line`, findings on each of `nodes` (an index, constraint or table name)
 * and none on `absentNodes`, or an audit finding on `fix.node` whose Drizzle fix is `fix.line`.
 * `withoutHypopg` runs it on the copy of the eval database that lacks the extension.
 */
export interface Defect {
	id: string;
	command:
		| "explain"
		| "investigate"
		| "audit"
		| "compare"
		| "drizzle"
		| "advise-index"
		| "verify"
		| "migrations"
		| "security";
	args: string[];
	withoutHypopg?: true;
	expect: {
		rules?: RuleId[];
		absentRules?: RuleId[];
		flagged?: FlaggedObject[];
		notFlagged?: FlaggedObject[];
		auditSection?: Exclude<keyof CommandResult<"audit">, "countersSince">;
		verdict?: CommandResult<"compare">["verdict"]["decision"];
		failedChecks?: CommandResult<"verify">["checks"][number]["check"][];
		passedChecks?: CommandResult<"verify">["checks"][number]["check"][];
		winnerColumns?: string[];
		noWinner?: boolean;
		location?: { rule: RuleId; file: string; line: number };
		nodes?: string[];
		absentNodes?: string[];
		fix?: { node: string; line: string };
	};
}

const APP_ROLE_RULES: RuleId[] = [
	"app_role_superuser",
	"app_role_bypass_rls",
	"app_role_create_privileges",
	"app_role_owns_rls_table",
	"function_in_writable_schema",
];

const PLANTED_RULES: RuleId[] = [
	"seq_scan_selective_filter",
	"index_filter_removes_most_rows",
	"deep_offset",
	"generic_plan_worse",
	"n_plus_one",
	"n_plus_one_scaling",
	"join_filter_removes_most_rows",
	"hash_aggregate_spills",
];

/**
 * Rules a rerun can flip with no fixture change, timing (`jit_on_short_query`, `planning_exceeds_execution`,
 * `trigger_time`, `serialize_heavy`) or cache state (`shared_read_on_warm_runs`): left out of the
 * comparison of two runs of a defect and never expected.
 */
export const NOISY_RULES: readonly RuleId[] = [
	"jit_on_short_query",
	"planning_exceeds_execution",
	"trigger_time",
	"serialize_heavy",
	"shared_read_on_warm_runs",
];

const MIGRATION_RULES: RuleId[] = [
	"index_not_concurrent",
	"add_column_rewrite",
	"column_type_rewrite",
	"set_not_null_scan",
	"constraint_not_valid_missing",
	"unique_constraint_lock",
	"rls_disabled",
	"policy_dropped",
	"public_table_grant",
	"schema_create_to_public",
	"public_default_privileges",
	"security_definer_search_path",
	"external_access_extension",
	"app_role_superuser",
	"app_role_bypass_rls",
];

function defectFile(name: string): string {
	return join(DEFECTS_DIR, name);
}

/** A drizzle-kit migrations folder linted with `migrations lint`: planted when it names a rule, else a control. */
function migrationDefect(id: string, rule?: RuleId): Defect {
	const expect = rule
		? { rules: [rule], absentRules: MIGRATION_RULES.filter((other) => other !== rule) }
		: { absentRules: MIGRATION_RULES };

	return { id: `migration-${id}`, command: "migrations", args: ["lint", join(MIGRATIONS_DIR, id)], expect };
}

function securityScan(name: string): string[] {
	return ["--repo", EVAL_DRIZZLE_APP, "--path", join(SECURITY_DIR, name)];
}

function securityDefect(id: string, file: string, rule: RuleId, line: number): Defect {
	return {
		id,
		command: "security",
		args: securityScan(file),
		expect: { rules: [rule], location: { rule, file: join(SECURITY_DIR, file), line } },
	};
}

function tenantScan(name: string): string[] {
	return [...securityScan(name), "--tenant-column", "tenant_id"];
}

function securityControl(id: string, file: string): Defect {
	return { id, command: "security", args: securityScan(file), expect: { absentRules: CODE_SECURITY_RULES } };
}

function writeRun(query: string, ...args: string[]): string[] {
	return ["--write", "--runs", "2", "--file", defectFile(query), ...args];
}

function writeRewrite(id: string, query: string, after: string, expect: Defect["expect"]): Defect {
	return { id, command: "verify", args: writeRun(query, "--after-file", defectFile(after)), expect };
}

function tallyRewrite(id: string, query: string, after: string, expect: Defect["expect"]): Defect {
	const setup = ["--setup", defectFile("write-tallies.setup.sql")];
	const args = ["--write", "--runs", "5", ...setup, "--file", defectFile(query), "--after-file", defectFile(after)];

	return { id, command: "verify", args, expect };
}

/** A write of every row of a committed table: what khazad's own dead rows do to the buffers and the plan must decide nothing. */
function bulkRewrite(id: string, expect: Defect["expect"]): Defect {
	const args = [
		"--write",
		"--runs",
		"5",
		"--file",
		defectFile(`${id}.sql`),
		"--after-file",
		defectFile(`${id}-after.sql`),
	];

	return { id, command: "verify", args, expect };
}

const SINGLE_LOGIN = "[101000]";

const DELETED_PARENT = ["--setup", defectFile("write-parent.setup.sql")];
const INDEXED_CHILD = [...DELETED_PARENT, "--setup", defectFile("write-parent-indexed.setup.sql")];

/**
 * What a write costs and what a rewrite of it may change: the foreign key check no plan shows, the advisor on a
 * write, then rewrites that update other rows, another value or random rows (a keep is a false keep) next to the
 * equivalent ones, which must be kept.
 */
const WRITE_DEFECTS: readonly Defect[] = [
	{
		id: "write-fk-check-unindexed",
		command: "explain",
		args: writeRun("write-delete-parent.sql", ...DELETED_PARENT),
		expect: {
			rules: ["fk_without_index"],
			nodes: ["orders_user_id_fkey"],
			absentNodes: ["invoices_user_id_fkey"],
		},
	},
	{
		id: "write-fk-check-indexed",
		command: "explain",
		args: writeRun("write-delete-parent.sql", ...INDEXED_CHILD),
		expect: { absentRules: ["fk_without_index", ...PLANTED_RULES] },
	},
	{
		id: "write-advisor-fk-check",
		command: "advise-index",
		args: writeRun("write-delete-parent.sql", ...DELETED_PARENT),
		expect: { winnerColumns: ["user_id"] },
	},
	{
		id: "write-advisor-where",
		command: "advise-index",
		args: writeRun("write-update-where.sql"),
		expect: { winnerColumns: ["user_id"] },
	},
	{
		id: "write-advisor-already-indexed",
		command: "advise-index",
		args: writeRun("write-delete-child.sql"),
		expect: { noWinner: true },
	},
	{
		id: "write-index-nobody-reads",
		command: "compare",
		args: writeRun("write-delete-child.sql", "--index", "CREATE INDEX ON orders (total)"),
		expect: { verdict: "reject" },
	},
	{
		id: "write-row-by-row",
		command: "investigate",
		args: ["--write", "--drizzle", defectFile("write-row-by-row.ts"), "--repo", EVAL_DRIZZLE_APP, "--run"],
		expect: {
			rules: ["n_plus_one"],
			location: { rule: "n_plus_one", file: join(EVAL_DRIZZLE_APP, "src", "orders.writes.ts"), line: 9 },
		},
	},
	{
		id: "write-batched",
		command: "investigate",
		args: ["--write", "--drizzle", defectFile("write-batched.ts"), "--repo", EVAL_DRIZZLE_APP, "--run"],
		expect: { absentRules: ["fk_without_index", ...PLANTED_RULES] },
	},
	writeRewrite("write-rewrite-other-rows", "write-update-slow.sql", "write-update-other-rows.sql", {
		verdict: "reject",
		failedChecks: ["same_rows"],
	}),
	writeRewrite("write-rewrite-other-value", "write-update-slow.sql", "write-update-other-value.sql", {
		verdict: "reject",
		failedChecks: ["same_rows"],
	}),
	writeRewrite("write-rewrite-random-rows", "write-random-rows.sql", "write-random-rows-fast.sql", {
		verdict: "reject",
	}),
	writeRewrite("write-rewrite-same-rows", "write-update-slow.sql", "write-update-same-rows.sql", {
		verdict: "keep",
	}),
	writeRewrite("write-rewrite-no-op-skipped", "write-no-op.sql", "write-no-op-skipped.sql", { verdict: "keep" }),
	writeRewrite("write-rewrite-volatile-column", "write-insert-volatile.sql", "write-insert-volatile-fast.sql", {
		verdict: "keep",
	}),
	tallyRewrite("write-column-named-n-other-value", "write-tally-slow.sql", "write-tally-other-value.sql", {
		verdict: "reject",
		failedChecks: ["same_rows"],
	}),
	tallyRewrite("write-column-named-n-same-rows", "write-tally-slow.sql", "write-tally.sql", { verdict: "keep" }),
	tallyRewrite("write-count-of-no-row", "write-count-nothing-slow.sql", "write-count-nothing.sql", {
		verdict: "reject",
	}),
	tallyRewrite("write-count-of-rows", "write-count-slow.sql", "write-count.sql", { verdict: "keep" }),
	tallyRewrite("write-function-other-rows", "write-function-slow.sql", "write-function-other-rows.sql", {
		verdict: "reject",
		failedChecks: ["same_rows"],
	}),
	tallyRewrite("write-function-same-rows", "write-function-slow.sql", "write-function.sql", { verdict: "keep" }),
	bulkRewrite("write-bulk-loss", { verdict: "reject", failedChecks: ["no_regression"] }),
	bulkRewrite("write-bulk-same", { verdict: "reject", passedChecks: ["no_regression", "same_rows"] }),
	bulkRewrite("write-bulk-gain", { verdict: "keep" }),
];

function verifyRewrite(query: string, after: string, ...args: string[]): string[] {
	return ["--file", defectFile(query), "--after-file", defectFile(after), ...args];
}

/** The order of an ordered read: lost or reversed it must not be kept, rows tied for the ORDER BY may swap. */
const ORDER_DEFECTS: readonly Defect[] = [
	{
		id: "verify-order-dropped",
		command: "verify",
		args: verifyRewrite("verify-ordered-slow.sql", "verify-ordered-dropped.sql"),
		expect: { verdict: "reject" },
	},
	{
		id: "verify-order-reversed",
		command: "verify",
		args: verifyRewrite("verify-ordered-slow.sql", "verify-ordered-reversed.sql"),
		expect: { verdict: "reject", failedChecks: ["same_rows"] },
	},
	{
		id: "verify-order-other-key",
		command: "verify",
		args: verifyRewrite("verify-ordered-slow.sql", "verify-ordered.sql"),
		expect: { verdict: "keep" },
	},
	{
		id: "verify-order-ties-swap",
		command: "verify",
		args: verifyRewrite("verify-tied-slow.sql", "verify-tied.sql"),
		expect: { verdict: "keep" },
	},
];

/**
 * What a verdict on shared blocks alone gets wrong. Each threshold of khazad's own has a defect just beyond it and
 * a control just inside; `pg_sleep` sets the times, so a ratio does not depend on the machine.
 */
const VERDICT_DEFECTS: readonly Defect[] = [
	{
		id: "verify-spill",
		command: "verify",
		args: verifyRewrite("verify-by-id.sql", "verify-by-date.sql"),
		expect: { verdict: "reject", failedChecks: ["no_regression"] },
	},
	{
		id: "verify-same-spill",
		command: "verify",
		args: [
			"--file",
			defectFile("verify-spilling-sort.sql"),
			"--setup",
			defectFile("verify-small-work-mem.setup.sql"),
			"--index",
			"CREATE INDEX ON payments (amount)",
		],
		expect: { verdict: "keep" },
	},
	{
		id: "verify-quadratic",
		command: "verify",
		args: verifyRewrite("verify-exists.sql", "verify-exists-quadratic.sql"),
		expect: { verdict: "reject", failedChecks: ["no_regression"] },
	},
	{
		id: "verify-slower",
		command: "verify",
		args: verifyRewrite("verify-timed.sql", "verify-timed-slower.sql"),
		expect: { verdict: "reject", failedChecks: ["no_regression"] },
	},
	{
		id: "verify-slightly-slower",
		command: "verify",
		args: verifyRewrite("verify-timed.sql", "verify-timed-close.sql"),
		expect: { verdict: "keep" },
	},
	{
		id: "compare-faster",
		command: "compare",
		args: verifyRewrite("verify-timed.sql", "compare-timed-faster.sql"),
		expect: { verdict: "keep (time only)" },
	},
	{
		id: "compare-slightly-faster",
		command: "compare",
		args: verifyRewrite("verify-timed.sql", "compare-timed-close.sql"),
		expect: { verdict: "reject (noise)" },
	},
	{
		id: "compare-identical",
		command: "compare",
		args: verifyRewrite("verify-exists.sql", "verify-exists.sql"),
		expect: { verdict: "reject (noise)" },
	},
	{
		id: "compare-setting-faster",
		command: "compare",
		args: [
			"--file",
			defectFile("compare-paused.sql"),
			"--setup",
			defectFile("compare-pause-long.setup.sql"),
			"--after-setup",
			defectFile("compare-pause-short.setup.sql"),
		],
		expect: { verdict: "keep (time only)" },
	},
	{
		id: "verify-growth",
		command: "verify",
		args: verifyRewrite("verify-account-logins.sql", "verify-account-logins-exists.sql", "--params", SINGLE_LOGIN),
		expect: { verdict: "reject", failedChecks: ["no_regression"] },
	},
	{
		id: "verify-few-more-blocks",
		command: "verify",
		args: verifyRewrite("verify-account-logins.sql", "verify-account-logins-or.sql", "--params", SINGLE_LOGIN),
		expect: { passedChecks: ["no_regression"] },
	},
	{
		id: "compare-blocks-saved",
		command: "compare",
		args: verifyRewrite("verify-account-logins-exists.sql", "verify-account-logins.sql", "--params", SINGLE_LOGIN),
		expect: { verdict: "keep" },
	},
	{
		id: "compare-few-blocks-saved",
		command: "compare",
		args: verifyRewrite("verify-account-logins-or.sql", "verify-account-logins.sql", "--params", SINGLE_LOGIN),
		expect: { verdict: "reject (noise)" },
	},
	{
		id: "verify-rare-regression",
		command: "verify",
		args: verifyRewrite(
			"verify-recent-logins.sql",
			"verify-recent-logins-cast.sql",
			"--index",
			"CREATE INDEX ON logins (created_at DESC)",
		),
		expect: { verdict: "reject", failedChecks: ["no_regression"] },
	},
	{
		id: "verify-rare-holds",
		command: "verify",
		args: [
			"--file",
			defectFile("verify-recent-logins.sql"),
			"--index",
			"CREATE INDEX ON logins (account_id, created_at DESC)",
		],
		expect: { verdict: "keep" },
	},
	{
		id: "verify-real-combination",
		command: "verify",
		args: ["--file", defectFile("verify-region-logins.sql"), "--index", "CREATE INDEX ON logins (account_id, region)"],
		expect: { verdict: "reject" },
	},
	{
		id: "verify-generic-switch",
		command: "verify",
		args: ["--file", defectFile("verify-status-total.sql"), "--index", "CREATE INDEX ON orders (total DESC, id DESC)"],
		expect: { verdict: "reject", failedChecks: ["generic_plan"] },
	},
	{
		id: "verify-generic-never-picked",
		command: "verify",
		args: [
			"--file",
			defectFile("verify-email-prefix.sql"),
			"--params",
			'["User12345%"]',
			"--index",
			"CREATE INDEX ON users (email text_pattern_ops)",
		],
		expect: { verdict: "keep" },
	},
	{
		id: "generic-plan-never-picked",
		command: "investigate",
		args: ["--file", defectFile("verify-email-prefix.sql"), "--params", '["User123456@Example.com"]'],
		expect: { absentRules: ["generic_plan_worse"] },
	},
];

/**
 * The planted defects then the controls. Each is sized to beat its threshold by an order of magnitude,
 * so ANALYZE sampling cannot flip the rule; assertions are on rule ids, sections and verdicts, never timings.
 */
export const DEFECTS: readonly Defect[] = [
	{
		id: "fk-no-index",
		command: "audit",
		args: EVAL_DRIZZLE_SCHEMA,
		expect: {
			rules: ["fk_without_index"],
			auditSection: "unindexedForeignKeys",
			nodes: ["orders_user_id_fkey"],
			fix: { node: "orders_user_id_fkey", line: 'index("orders_user_id_idx").on(table.userId)' },
		},
	},
	{
		id: "unused-index",
		command: "audit",
		args: [],
		expect: { rules: ["unused_index"], auditSection: "unused", nodes: ["events_kind_idx"] },
	},
	{
		id: "duplicate-index",
		command: "audit",
		args: [],
		expect: { rules: ["duplicate_index"], auditSection: "duplicates", nodes: ["accounts_handle_idx"] },
	},
	{
		id: "invalid-index",
		command: "audit",
		args: [],
		expect: { rules: ["invalid_index"], auditSection: "invalid", nodes: ["tokens_value_idx"] },
	},
	{
		id: "bloat",
		command: "audit",
		args: [],
		expect: { rules: ["bloat"], auditSection: "deadOrUnanalyzed", nodes: ["public.sessions"] },
	},
	{
		id: "non-sargable",
		command: "explain",
		args: ["--file", defectFile("non-sargable.sql"), "--params", '["user123456@example.com"]'],
		expect: { rules: ["seq_scan_selective_filter"] },
	},
	{
		id: "n-plus-one",
		command: "investigate",
		args: ["--drizzle", defectFile("n-plus-one.ts"), "--repo", EVAL_DRIZZLE_APP, "--run"],
		expect: {
			rules: ["n_plus_one"],
			absentRules: ["stale_stats"],
			location: { rule: "n_plus_one", file: join(EVAL_DRIZZLE_APP, "src", "orders.repository.ts"), line: 12 },
		},
	},
	{
		id: "n-plus-one-scaling",
		command: "drizzle",
		args: [defectFile("n-plus-one-scaling.ts"), "--repo", EVAL_DRIZZLE_APP, "--run", ...scaleSetups()],
		expect: {
			rules: ["n_plus_one_scaling"],
			location: {
				rule: "n_plus_one_scaling",
				file: join(EVAL_DRIZZLE_APP, "src", "orders.repository.ts"),
				line: 12,
			},
		},
	},
	{
		id: "bounded-loop",
		command: "drizzle",
		args: [defectFile("bounded-loop.ts"), "--repo", EVAL_DRIZZLE_APP, "--run", ...scaleSetups()],
		expect: { absentRules: PLANTED_RULES },
	},
	{
		id: "estimate-off",
		command: "explain",
		args: ["--file", defectFile("estimate-off.sql"), "--params", '["user123456@example.com"]'],
		expect: { rules: ["estimate_off"] },
	},
	{
		id: "estimate-limit-cut",
		command: "explain",
		args: ["--file", defectFile("limit-cut-scan.sql"), "--params", '["user123456@example.com"]'],
		expect: { absentRules: ["estimate_off"] },
	},
	{
		id: "deep-offset",
		command: "explain",
		args: ["--file", defectFile("deep-offset.sql")],
		expect: { rules: ["deep_offset"] },
	},
	{
		id: "generic-plan-regression",
		command: "investigate",
		args: ["--file", defectFile("generic-plan-regression.sql"), "--params", '["pending"]'],
		expect: { rules: ["generic_plan_worse"], absentRules: ["stale_stats"] },
	},
	{
		id: "join-filter",
		command: "explain",
		args: ["--file", defectFile("join-filter.sql")],
		expect: { rules: ["join_filter_removes_most_rows"] },
	},
	{
		id: "hash-aggregate-spill",
		command: "explain",
		args: ["--file", defectFile("hash-aggregate-spill.sql")],
		expect: { rules: ["hash_aggregate_spills"] },
	},
	{
		id: "seeded-scale-seq-scan",
		command: "explain",
		args: [
			"--file",
			defectFile("seeded-scale.sql"),
			"--params",
			'["pending"]',
			...seededSetup("schema", "insert", "analyze"),
		],
		expect: { rules: ["seq_scan_selective_filter"] },
	},
	{
		id: "seeded-scale-indexed",
		command: "explain",
		args: [
			"--file",
			defectFile("seeded-scale.sql"),
			"--params",
			'["pending"]',
			...seededSetup("schema", "insert", "index", "analyze"),
		],
		expect: { absentRules: PLANTED_RULES },
	},
	{
		id: "redundant-index",
		command: "audit",
		args: [],
		expect: { rules: ["redundant_index"], auditSection: "redundant", nodes: ["invoices_user_id_idx"] },
	},
	{
		id: "audit-controls",
		command: "audit",
		args: [],
		expect: {
			absentNodes: ["users_email_idx", "users_pkey", "orders_pkey", "accounts_handle_key", "accounts_pkey"],
		},
	},
	{
		id: "security-app-role",
		command: "audit",
		args: ["--security", "--app-role", "postgres"],
		expect: {
			flagged: [
				{ rule: "app_role_superuser", object: "postgres" },
				{ rule: "app_role_bypass_rls", object: "postgres" },
				{ rule: "app_role_create_privileges", object: "postgres" },
				{ rule: "app_role_owns_rls_table", object: "sec.tenant_notes" },
				{ rule: "function_in_writable_schema", object: "sec" },
			],
			notFlagged: [{ rule: "app_role_owns_rls_table", object: "sec.tenant_secrets" }],
		},
	},
	{
		id: "security-schema",
		command: "audit",
		args: ["--security", "--app-role", "khazad_eval_app"],
		expect: {
			flagged: [
				{ rule: "schema_create_to_public", object: "sec_open" },
				{ rule: "public_table_grant", object: "sec.price_list" },
				{ rule: "public_default_privileges", object: "default privileges of postgres on tables in schema sec_open" },
				{ rule: "security_definer_search_path", object: "sec.definer_open()" },
				{ rule: "external_access_extension", object: "extension dblink" },
				{ rule: "sensitive_column_plain_text", object: "sec.accounts.password" },
			],
			notFlagged: [
				{ rule: "schema_create_to_public", object: "sec" },
				{ rule: "schema_create_to_public", object: "public" },
				{ rule: "public_table_grant", object: "sec.audit_log" },
				{ rule: "public_default_privileges", object: "default privileges of postgres on tables in schema sec" },
				{ rule: "security_definer_search_path", object: "sec.definer_pinned()" },
				{ rule: "security_definer_search_path", object: "sec.definer_revoked()" },
				{ rule: "external_access_extension", object: "extension pgcrypto" },
				{ rule: "sensitive_column_plain_text", object: "sec.accounts.password_hash" },
				{ rule: "sensitive_column_plain_text", object: "sec.accounts.reset_token" },
			],
		},
	},
	{
		id: "good-index",
		command: "explain",
		args: ["--file", defectFile("good-index.sql"), "--params", '["User123456@Example.com"]'],
		expect: { absentRules: PLANTED_RULES },
	},
	{
		id: "join-equality",
		command: "explain",
		args: ["--file", defectFile("join-equality.sql")],
		expect: { absentRules: PLANTED_RULES },
	},
	{
		id: "hash-aggregate-small",
		command: "explain",
		args: ["--file", defectFile("hash-aggregate-small.sql")],
		expect: { absentRules: PLANTED_RULES },
	},
	{
		id: "security-app-role-control",
		command: "audit",
		args: ["--security", "--app-role", "khazad_eval_app"],
		expect: { absentRules: APP_ROLE_RULES },
	},
	{
		id: "non-sargable-fix",
		command: "compare",
		args: [
			"--file",
			defectFile("non-sargable.sql"),
			"--params",
			'["user123456@example.com"]',
			"--index",
			"CREATE INDEX ON users (lower(email))",
		],
		expect: { verdict: "keep" },
	},
	{
		id: "useless-index",
		command: "compare",
		args: [
			"--file",
			defectFile("non-sargable.sql"),
			"--params",
			'["user123456@example.com"]',
			"--index",
			"CREATE INDEX ON users (name)",
		],
		expect: { verdict: "reject" },
	},
	{
		id: "advisor-fk",
		command: "advise-index",
		args: ["--file", defectFile("advisor-fk.sql"), "--params", '["User123456@Example.com"]', ...EVAL_DRIZZLE_SCHEMA],
		expect: { winnerColumns: ["user_id"] },
	},
	{
		id: "advisor-tenant-order",
		command: "advise-index",
		args: ["--file", defectFile("advisor-tenant-order.sql"), "--params", "[42]", ...EVAL_DRIZZLE_SCHEMA],
		expect: { winnerColumns: ["tenant_id", "created_at"] },
	},
	{
		id: "advisor-sorted-range",
		command: "advise-index",
		args: ["--file", defectFile("advisor-sorted-range.sql"), "--params", "[3, 9500]"],
		expect: { winnerColumns: ["tenant_id", "created_at", "amount"] },
	},
	{
		id: "advisor-selective-range",
		command: "advise-index",
		args: ["--file", defectFile("advisor-selective-range.sql"), "--params", '[3, 9980, "2025-03-10"]'],
		expect: { winnerColumns: ["tenant_id", "amount", "created_at"] },
	},
	{
		id: "advisor-sorted-range-without-hypopg",
		command: "advise-index",
		args: ["--file", defectFile("advisor-sorted-range.sql"), "--params", "[3, 9500]"],
		withoutHypopg: true,
		expect: { winnerColumns: ["tenant_id", "created_at", "amount"] },
	},
	{
		id: "advisor-selective-range-without-hypopg",
		command: "advise-index",
		args: ["--file", defectFile("advisor-selective-range.sql"), "--params", '[3, 9980, "2025-03-10"]'],
		withoutHypopg: true,
		expect: { winnerColumns: ["tenant_id", "amount", "created_at"] },
	},
	{
		id: "advisor-already-indexed",
		command: "advise-index",
		args: ["--file", defectFile("advisor-already-indexed.sql"), "--params", "[4242]"],
		expect: { noWinner: true },
	},
	{
		id: "advisor-prisma-tenant-order",
		command: "advise-index",
		args: ["--prisma", defectFile("advisor-prisma-tenant-order.ts"), "--repo", PRISMA_APP],
		expect: { winnerColumns: ["tenant_id", "created_at"] },
	},
	{
		id: "advisor-prisma-already-indexed",
		command: "advise-index",
		args: ["--prisma", defectFile("advisor-prisma-already-indexed.ts"), "--repo", PRISMA_APP],
		expect: { noWinner: true },
	},
	{
		id: "verify-cold-regression",
		command: "verify",
		args: [
			"--file",
			defectFile("verify-status-total.sql"),
			"--params",
			'["pending"]',
			"--after-file",
			defectFile("verify-status-total-lower.sql"),
			"--index",
			"CREATE INDEX ON orders (total DESC, id DESC)",
		],
		expect: { verdict: "reject", failedChecks: ["no_regression"] },
	},
	{
		id: "verify-holds-everywhere",
		command: "verify",
		args: [
			"--file",
			defectFile("verify-status-total.sql"),
			"--params",
			'["pending"]',
			"--index",
			"CREATE INDEX ON orders (status, total DESC, id DESC)",
		],
		expect: { verdict: "keep" },
	},
	{
		id: "rqb-nested-relation",
		command: "investigate",
		args: ["--drizzle", defectFile("rqb-nested-relation.ts"), ...EVAL_DRIZZLE_RELATIONS],
		expect: { rules: ["seq_scan_selective_filter"], nodes: ["Seq Scan on orders users_orders"] },
	},
	{
		id: "rqb-nested-relation-indexed",
		command: "investigate",
		args: ["--drizzle", defectFile("rqb-nested-relation-indexed.ts"), ...EVAL_DRIZZLE_RELATIONS],
		expect: { absentRules: ["seq_scan_selective_filter"] },
	},
	...VERDICT_DEFECTS,
	...WRITE_DEFECTS,
	...ORDER_DEFECTS,
	migrationDefect("index-not-concurrent", "index_not_concurrent"),
	migrationDefect("index-concurrent"),
	migrationDefect("add-column-volatile-default", "add_column_rewrite"),
	migrationDefect("add-column-constant-default"),
	migrationDefect("column-type-int-to-bigint", "column_type_rewrite"),
	migrationDefect("column-type-varchar-widen"),
	migrationDefect("set-not-null", "set_not_null_scan"),
	migrationDefect("set-not-null-checked"),
	migrationDefect("foreign-key-valid", "constraint_not_valid_missing"),
	migrationDefect("foreign-key-not-valid"),
	migrationDefect("unique-constraint", "unique_constraint_lock"),
	migrationDefect("unique-using-index"),
	migrationDefect("sec-rls-disabled", "rls_disabled"),
	migrationDefect("sec-rls-forced"),
	migrationDefect("sec-policy-dropped", "policy_dropped"),
	migrationDefect("sec-policy-replaced"),
	migrationDefect("sec-grant-table-public", "public_table_grant"),
	migrationDefect("sec-grant-table-role"),
	migrationDefect("sec-grant-schema-create", "schema_create_to_public"),
	migrationDefect("sec-grant-schema-usage"),
	migrationDefect("sec-default-privileges-public", "public_default_privileges"),
	migrationDefect("sec-default-privileges-role"),
	migrationDefect("sec-definer-open-path", "security_definer_search_path"),
	migrationDefect("sec-definer-pinned-path"),
	migrationDefect("sec-extension-dblink", "external_access_extension"),
	migrationDefect("sec-extension-pgcrypto"),
	migrationDefect("sec-role-superuser", "app_role_superuser"),
	migrationDefect("sec-role-nosuperuser"),
	migrationDefect("sec-role-bypassrls", "app_role_bypass_rls"),
	migrationDefect("sec-role-nobypassrls"),
	securityDefect("sql-raw-dynamic", "raw-dynamic.ts", "sql_raw_dynamic", 9),
	securityControl("sql-raw-safe", "raw-safe.ts"),
	securityDefect("sql-identifier-dynamic", "identifier-dynamic.ts", "sql_identifier_dynamic", 8),
	securityControl("sql-identifier-safe", "identifier-safe.ts"),
	securityDefect("execute-dynamic-string", "execute-dynamic.ts", "execute_dynamic_string", 7),
	securityControl("execute-safe", "execute-safe.ts"),
	securityDefect("sql-string-concatenation", "concatenated-query.ts", "sql_string_concatenation", 8),
	securityControl("sql-concatenation-safe", "concatenated-safe.ts"),
	securityDefect("where-may-be-undefined", "lost-filter.ts", "where_may_be_undefined", 14),
	securityControl("where-guarded", "lost-filter-safe.ts"),
	securityDefect("write-without-where", "write-without-where.ts", "write_without_where", 8),
	securityControl("write-with-where", "write-safe.ts"),
	securityDefect("mass-assignment", "mass-assignment.ts", "mass_assignment", 12),
	securityControl("mass-assignment-parsed", "mass-assignment-safe.ts"),
	securityDefect("like-unescaped-input", "like-unescaped.ts", "like_unescaped_input", 12),
	securityControl("like-escaped", "like-safe.ts"),
	securityDefect("limit-from-input", "limit-from-input.ts", "limit_from_input", 12),
	securityControl("limit-capped", "limit-safe.ts"),
	{
		id: "tenant-predicate-missing",
		command: "security",
		args: tenantScan("tenant-missing.ts"),
		expect: {
			rules: ["tenant_predicate_missing"],
			location: { rule: "tenant_predicate_missing", file: join(SECURITY_DIR, "tenant-missing.ts"), line: 9 },
		},
	},
	{
		id: "tenant-predicate-or",
		command: "security",
		args: tenantScan("tenant-or.ts"),
		expect: {
			rules: ["tenant_predicate_missing"],
			location: { rule: "tenant_predicate_missing", file: join(SECURITY_DIR, "tenant-or.ts"), line: 9 },
		},
	},
	{
		id: "tenant-predicate-owner-join",
		command: "security",
		args: tenantScan("tenant-owner-join.ts"),
		expect: {
			rules: ["tenant_predicate_missing"],
			location: { rule: "tenant_predicate_missing", file: join(SECURITY_DIR, "tenant-owner-join.ts"), line: 10 },
		},
	},
	{
		id: "tenant-predicate-safe",
		command: "security",
		args: tenantScan("tenant-safe.ts"),
		expect: { absentRules: ["tenant_predicate_missing", ...CODE_SECURITY_RULES] },
	},
	{
		id: "security-tenant-rls",
		command: "audit",
		args: ["--security", "--tenant-column", "tenant_id"],
		expect: {
			flagged: [
				{ rule: "tenant_table_without_rls", object: "sec.tenant_projects" },
				{ rule: "rls_policy_tenant_drift", object: "sec.tenant_invoices" },
				{ rule: "rls_policy_tenant_drift", object: "sec.tenant_receipts" },
				{ rule: "rls_policy_tenant_drift", object: "sec.tenant_files" },
				{ rule: "rls_enabled_without_policy", object: "sec.tenant_notes" },
			],
			notFlagged: [
				{ rule: "tenant_table_without_rls", object: "sec.tenant_tasks" },
				{ rule: "rls_policy_tenant_drift", object: "sec.tenant_tasks" },
				{ rule: "rls_policy_tenant_drift", object: "sec.tenant_comments" },
				{ rule: "rls_policy_tenant_drift", object: "sec.tenant_orders" },
				{ rule: "rls_enabled_without_policy", object: "sec.tenant_tasks" },
			],
		},
	},
	{
		id: "drizzle-orm-vulnerable-version",
		command: "security",
		args: ["--repo", EVAL_VULNERABLE_DRIZZLE_APP],
		expect: {
			rules: ["drizzle_orm_vulnerable_version"],
			location: {
				rule: "drizzle_orm_vulnerable_version",
				file: join(EVAL_VULNERABLE_DRIZZLE_APP, "package.json"),
				line: 6,
			},
		},
	},
	{
		id: "drizzle-orm-fixed-version",
		command: "security",
		args: ["--repo", EVAL_DRIZZLE_APP, "--path", join(EVAL_DRIZZLE_APP, "src", "orders.repository.ts")],
		expect: { absentRules: ["drizzle_orm_vulnerable_version", ...CODE_SECURITY_RULES] },
	},
];
