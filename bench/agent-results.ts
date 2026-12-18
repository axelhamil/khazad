import { isObject } from "@packages/kit/values";

/** A fix the labeled set accepts for a query: an index on `table` whose first key column is `leadingColumn`. */
export interface AcceptedFix {
	table: string;
	leadingColumn: string;
}

const DECISIONS = ["propose", "no_fix", "failed", "pending"] as const;
const VERIFY = ["keep", "reject", null] as const;
const VERIFIER = ["confirmed", "downgraded", "rejected", "unverified", null] as const;
const EXPECTED = ["fix", "no_fix", "unlabeled"] as const;
const CORRECT = [true, false, null] as const;

/** What the agent did on one autopilot query, what verify and the sql-verifier said, and how the labels judge it. */
export interface AgentEvalQuery {
	run: string | null;
	statement: string;
	decision: (typeof DECISIONS)[number];
	indexes: string[];
	verify: (typeof VERIFY)[number];
	verifier: (typeof VERIFIER)[number];
	expected: (typeof EXPECTED)[number];
	correct: (typeof CORRECT)[number];
}

/** Tokens and cost of the whole agent run, as the harness reported them (sub agents included). */
export interface AgentUsage {
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	costUsd: number;
	durationMs: number;
}

/**
 * The totals of an agent eval: proposals, those the verifier kept (`confirmed`), the kept ones the labels call
 * right, precision (right over kept, `null` when none was kept), labeled fixes left without a right kept proposal,
 * and tokens (input, output, cache) and cost per query.
 */
export interface AgentTotals {
	queries: number;
	proposals: number;
	kept: number;
	keptCorrect: number;
	precision: number | null;
	missedFixes: number;
	tokensPerQuery: number;
	costPerQueryUsd: number;
}

/**
 * The results file of `pnpm eval:agent`, version 1: who ran what on which app, each query, usage and totals.
 * `model` is the pinned model of the session, `models` every model the harness billed (sub agents included).
 */
export interface AgentEvalResult {
	schemaVersion: 1;
	date: string;
	model: string;
	models: string[];
	harness: "claude-code";
	app: { repository: string; commit: string };
	khazadCommit: string;
	queries: AgentEvalQuery[];
	usage: AgentUsage;
	totals: AgentTotals;
}

/**
 * Judges one query against its accepted fixes (`undefined`: the labels say the query needs none). Only a proposal
 * the sql-verifier confirmed is judged: right when one of its indexes is on an accepted table with the accepted
 * leading column, wrong otherwise (a rewrite cannot replace a missing index, a fix where none is needed is wrong).
 */
export function judgeQuery(
	accepted: readonly AcceptedFix[] | undefined,
	indexes: readonly string[],
	verifier: AgentEvalQuery["verifier"],
): Pick<AgentEvalQuery, "expected" | "correct"> {
	const expected = accepted ? "fix" : "no_fix";

	if (verifier !== "confirmed") return { expected, correct: null };

	const right = indexes.map(indexTarget).some((target) => accepted?.some((fix) => sameFix(fix, target)) ?? false);

	return { expected, correct: right };
}

/** Totals of the judged queries and the run's usage. Pure. */
export function agentTotals(queries: readonly AgentEvalQuery[], usage: AgentUsage): AgentTotals {
	const kept = queries.filter((query) => query.verifier === "confirmed");
	const keptCorrect = kept.filter((query) => query.correct === true).length;
	const count = Math.max(queries.length, 1);
	const tokens = usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;

	return {
		queries: queries.length,
		proposals: queries.filter((query) => query.decision === "propose").length,
		kept: kept.length,
		keptCorrect,
		precision: kept.length === 0 ? null : keptCorrect / kept.length,
		missedFixes: queries.filter((query) => query.expected === "fix" && query.correct !== true).length,
		tokensPerQuery: Math.round(tokens / count),
		costPerQueryUsd: usage.costUsd / count,
	};
}

/**
 * Validates a results file against version 1 of `AgentEvalResult`. Contract: never throws; a bad value is
 * `{ ok: false, reasons }`, one `path: problem` per bad field.
 */
export function parseAgentEvalResult(
	value: unknown,
): { ok: true; result: AgentEvalResult } | { ok: false; reasons: string[] } {
	const reasons = resultReasons(value);

	if (reasons.length > 0 || !isAgentEvalResult(value)) return { ok: false, reasons };

	return { ok: true, result: value };
}

/** The markdown table of a result: one row per query, then the totals line. */
export function renderAgentTable(result: AgentEvalResult): string {
	const { totals } = result;
	const rows = result.queries.map((query) =>
		[
			query.run ?? query.statement,
			query.decision,
			query.indexes.join("; ") || "none",
			query.verify ?? "none",
			query.verifier ?? "none",
			query.expected,
			query.correct === null ? "not judged" : query.correct ? "yes" : "no",
		].join(" | "),
	);
	const precision = totals.precision === null ? "n/a" : totals.precision.toFixed(2);

	return [
		"| query | agent | indexes | verify | sql-verifier | label | right |",
		"| --- | --- | --- | --- | --- | --- | --- |",
		...rows.map((row) => `| ${row} |`),
		"",
		`precision ${precision} (${totals.keptCorrect}/${totals.kept} kept), ${totals.tokensPerQuery.toLocaleString("en-US")} tokens and $${totals.costPerQueryUsd.toFixed(2)} per query, model ${result.model}`,
	].join("\n");
}

function indexTarget(ddl: string): { table: string; leadingColumn: string } | undefined {
	const match = /\bON\s+(?:ONLY\s+)?(?:"?\w+"?\.)?"?(\w+)"?\s*(?:USING\s+\w+\s*)?\(\s*"?(\w+)"?/i.exec(ddl);

	if (!match?.[1] || !match[2]) return undefined;

	return { table: match[1], leadingColumn: match[2] };
}

function sameFix(fix: AcceptedFix, target: AcceptedFix | undefined): boolean {
	return target?.table === fix.table && target.leadingColumn === fix.leadingColumn;
}

function isAgentEvalResult(value: unknown): value is AgentEvalResult {
	return resultReasons(value).length === 0;
}

type Check = (value: unknown) => string | undefined;

const isText: Check = (value) => (typeof value === "string" ? undefined : "not a string");
const isNumber: Check = (value) => (typeof value === "number" && Number.isFinite(value) ? undefined : "not a number");
const isNullableNumber: Check = (value) => (value === null ? undefined : isNumber(value));
const isTextList: Check = (value) =>
	Array.isArray(value) && value.every((item) => typeof item === "string") ? undefined : "not a list of strings";
const isNullableText: Check = (value) => (value === null ? undefined : isText(value));

function oneOf(options: readonly unknown[]): Check {
	return (value) => (options.includes(value) ? undefined : `not one of ${options.map(String).join(", ")}`);
}

const QUERY_FIELDS: Record<keyof AgentEvalQuery, Check> = {
	run: isNullableText,
	statement: isText,
	decision: oneOf(DECISIONS),
	indexes: isTextList,
	verify: oneOf(VERIFY),
	verifier: oneOf(VERIFIER),
	expected: oneOf(EXPECTED),
	correct: oneOf(CORRECT),
};

const USAGE_FIELDS: Record<keyof AgentUsage, Check> = {
	inputTokens: isNumber,
	outputTokens: isNumber,
	cacheReadTokens: isNumber,
	cacheWriteTokens: isNumber,
	costUsd: isNumber,
	durationMs: isNumber,
};

const TOTALS_FIELDS: Record<keyof AgentTotals, Check> = {
	queries: isNumber,
	proposals: isNumber,
	kept: isNumber,
	keptCorrect: isNumber,
	precision: isNullableNumber,
	missedFixes: isNumber,
	tokensPerQuery: isNumber,
	costPerQueryUsd: isNumber,
};

const TOP_FIELDS: Record<"schemaVersion" | "date" | "model" | "models" | "harness" | "khazadCommit", Check> = {
	schemaVersion: oneOf([1]),
	date: isText,
	model: isText,
	models: isTextList,
	harness: oneOf(["claude-code"]),
	khazadCommit: isText,
};

function resultReasons(value: unknown): string[] {
	if (!isObject(value)) return ["result: not an object"];

	const queries = Array.isArray(value.queries)
		? value.queries.flatMap((query, index) => objectReasons(query, QUERY_FIELDS, `queries.${index}`))
		: ["queries: not a list"];

	return [
		...objectReasons(value, TOP_FIELDS, ""),
		...objectReasons(value.app, { repository: isText, commit: isText }, "app"),
		...queries,
		...objectReasons(value.usage, USAGE_FIELDS, "usage"),
		...objectReasons(value.totals, TOTALS_FIELDS, "totals"),
	];
}

function objectReasons(value: unknown, fields: Record<string, Check>, path: string): string[] {
	const at = (field: string) => (path === "" ? field : `${path}.${field}`);

	if (!isObject(value)) return [`${path}: not an object`];

	return Object.entries(fields).flatMap(([field, check]) => {
		const problem = check(value[field]);

		return problem ? [`${at(field)}: ${problem}`] : [];
	});
}
