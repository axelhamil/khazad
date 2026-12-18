import { truncate } from "@packages/kit/format";

export interface ReportedQuery {
	statement: string;
	query: string;
	status: string;
	verdict?: string;
	reason?: string;
	failure?: { stage: string; code: string; message: string };
}

export interface AutopilotReport {
	run: string;
	top: number;
	queries: readonly ReportedQuery[];
	documents: readonly string[];
}

const QUERY_CHARS = 80;

export function renderAutopilotReport(report: AutopilotReport): string {
	const head = [
		`# khazad autopilot: run ${report.run}`,
		`Top ${report.top} statements of pg_stat_statements, ${report.queries.length} investigated. The stored verdict is the sql-verifier's, never the proposer's.`,
		summary(report.queries),
		failures(report.queries),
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

export function outcomeOf(query: ReportedQuery): string {
	if (query.failure) return `failed at ${query.failure.stage} (${query.failure.code})`;

	if (query.status === "verified") return `verified: ${query.verdict ?? ""}`;

	if (query.status === "no_fix") return `no fix: ${query.reason ?? ""}`;

	return query.status.replace("_", " ");
}

function cell(text: string): string {
	return text.replaceAll("|", "\\|").replaceAll("\n", " ").replaceAll("`", "'");
}
