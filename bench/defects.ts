import { join } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import type { RuleId } from "@packages/contract/rule-ids";

const EVAL = join(import.meta.dir, "..", "fixtures", "eval");
const DEFECTS_DIR = join(EVAL, "defects");

/** The tables, indexes and planted audit defects, committed once on the eval database. */
export const EVAL_SCHEMA = join(EVAL, "schema.sql");

/** Deterministic data for `EVAL_SCHEMA`: `setseed(0.42)`, `random()` and `generate_series`; the runner runs `ANALYZE` after it, from a new connection. */
export const EVAL_SEED = join(EVAL, "seed.sql");

const EVAL_DRIZZLE_APP = join(EVAL, "drizzle-app");
const EVAL_DRIZZLE_SCHEMA = ["--repo", EVAL_DRIZZLE_APP, "--schema", join(EVAL_DRIZZLE_APP, "src", "schema.ts")];

/**
 * One planted defect or control: the khazad command and its arguments, without `--url` and `--json`
 * that the runner adds (paths are absolute, the working directory does not matter), and what the run
 * must show: rule ids present or absent, a non-empty audit section, a compare or verify verdict, the verify
 * checks that must fail (`failedChecks`), an advisor winner whose key columns are exactly `winnerColumns` and
 * whose verdict is `keep`, or no advisor winner (`noWinner`),  or a finding of `location.rule` at
 * `location.file` (absolute) and `location.line`, findings on each of `nodes` (an index, constraint or table name)
 * and none on `absentNodes`, an audit finding on `fix.node` whose Drizzle fix is `fix.line`.
 */
export interface Defect {
	id: string;
	command: "explain" | "investigate" | "audit" | "compare" | "drizzle" | "advise-index" | "verify";
	args: string[];
	expect: {
		rules?: RuleId[];
		absentRules?: RuleId[];
		auditSection?: Exclude<keyof CommandResult<"audit">, "countersSince">;
		verdict?: CommandResult<"compare">["verdict"]["decision"];
		failedChecks?: CommandResult<"verify">["checks"][number]["check"][];
		winnerColumns?: string[];
		noWinner?: boolean;
		location?: { rule: RuleId; file: string; line: number };
		nodes?: string[];
		absentNodes?: string[];
		fix?: { node: string; line: string };
	};
}

const PLANTED_RULES: RuleId[] = [
	"seq_scan_selective_filter",
	"index_filter_removes_most_rows",
	"deep_offset",
	"generic_plan_worse",
	"n_plus_one",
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

function defectFile(name: string): string {
	return join(DEFECTS_DIR, name);
}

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
		id: "advisor-already-indexed",
		command: "advise-index",
		args: ["--file", defectFile("advisor-already-indexed.sql"), "--params", "[4242]"],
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
];
