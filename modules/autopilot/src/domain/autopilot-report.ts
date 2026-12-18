import { int, truncate } from "@packages/kit/format";

export interface ReportedQuery {
	statement: string;
	query: string;
	status: string;
	verdict?: string;
	reason?: string;
	failure?: { stage: string; code: string; message: string };
}

export interface AgentUsageTotals {
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	costUsd: number;
}

export interface AgentSummary extends AgentUsageTotals {
	cli: string | null;
	reason?: string;
	model?: string;
	calls: number;
}

export interface AutopilotReport {
	run: string;
	top: number;
	queries: readonly ReportedQuery[];
	documents: readonly string[];
	agent: AgentSummary;
}

const QUERY_CHARS = 80;

export function renderAutopilotReport(report: AutopilotReport): string {
	const head = [
		`# khazad autopilot: run ${report.run}`,
		`Top ${report.top} statements of pg_stat_statements, ${report.queries.length} investigated. The stored verdict is the sql-verifier's, never the proposer's.`,
		summary(report.queries),
		failures(report.queries),
		agentSection(report.agent),
	];
	const overview = head.filter((section) => section !== "").join("\n\n");

	return `${[overview, ...report.documents].join("\n\n---\n\n")}\n`;
}

function summary(queries: readonly ReportedQuery[]): string {
	const rows = queries.map(
		(query) => `| ${query.statement} | \`${cell(truncate(query.query, QUERY_CHARS))}\` | ${cell(outcomeOf(query))} |`,
	);

	return ["## Summary", "", "| Statement | Query | Outcome |", "| --- | --- | --- |", ...rows].join("\n");
}

function failures(queries: readonly ReportedQuery[]): string {
	const failed = queries.flatMap(({ statement, failure }) =>
		failure ? [`- ${statement}: failed at ${failure.stage} (${failure.code}): ${failure.message}`] : [],
	);

	return failed.length === 0 ? "" : ["## Failures", "", ...failed].join("\n");
}

export function agentSummary(
	agent: Pick<AgentSummary, "cli" | "reason" | "model">,
	calls: readonly AgentUsageTotals[],
): AgentSummary {
	const sum = (field: keyof AgentUsageTotals) => calls.reduce((total, call) => total + call[field], 0);

	return {
		...agent,
		calls: calls.length,
		inputTokens: sum("inputTokens"),
		outputTokens: sum("outputTokens"),
		cacheReadTokens: sum("cacheReadTokens"),
		cacheWriteTokens: sum("cacheWriteTokens"),
		costUsd: sum("costUsd"),
	};
}

function agentSection(agent: AgentSummary): string {
	if (agent.calls === 0) return "";

	const cli = agent.cli ?? "the agent CLI";
	const who = agent.model ? `${cli} (${agent.model})` : cli;
	const tokens = `${int(agent.inputTokens)} input, ${int(agent.outputTokens)} output, ${int(agent.cacheReadTokens)} cache read and ${int(agent.cacheWriteTokens)} cache write tokens`;

	return [
		"## Agent",
		"",
		`${agent.calls} calls to ${who}: ${tokens}, $${agent.costUsd.toFixed(2)}, as ${cli} reported them.`,
	].join("\n");
}

export function outcomeOf(query: ReportedQuery): string {
	if (query.failure) return `failed at ${query.failure.stage} (${query.failure.code})`;

	if (query.status === "verified") return `verified: ${query.verdict ?? ""}`;

	if (query.status === "no_fix") return `no fix: ${query.reason ?? ""}`;

	return query.status.replace("_", " ");
}

function cell(text: string): string {
	return text.replaceAll("|", "\\|").replaceAll("\n", " ").replaceAll("`", "'");
}
