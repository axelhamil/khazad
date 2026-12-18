import type { AgentUsage } from "@packages/agents/headless";

/** A fix the labeled set accepts for a query: an index on `table` whose first key column is `leadingColumn`. */
export interface AcceptedFix {
	table: string;
	leadingColumn: string;
}

/** What the agent did on one autopilot query, what verify and the sql-verifier said, and how the labels judge it. */
export interface AgentEvalQuery {
	run: string | null;
	statement: string;
	decision: "propose" | "no_fix" | "failed" | "pending";
	indexes: string[];
	verify: "keep" | "reject" | null;
	verifier: "confirmed" | "downgraded" | "rejected" | null;
	expected: "fix" | "no_fix" | "unlabeled";
	correct: boolean | null;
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
