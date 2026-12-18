import { compareText } from "@packages/kit/values";

export type Severity = "error" | "warning" | "note";

export interface ReportVerdict {
	decision: string;
	rule: string;
	reason: string;
	bufferChange: number;
	timeChange: number;
}

export interface ReportFinding {
	severity: Severity;
	rule: string;
	subject: string;
	node: string;
	hint: string;
	buffers: number;
	costMs: number;
	location?: string;
}

export interface ReportStatement {
	label: string;
	query: string;
	planExcerpt?: string;
	verdict?: ReportVerdict;
}

export interface ReportProposal {
	label: string;
	ddl: string;
	verdict: ReportVerdict;
	chosen: boolean;
	drizzleLine?: string;
	rollout?: string;
	renderError?: string;
}

export interface ReportModel {
	command: string;
	findings: ReportFinding[];
	statements: ReportStatement[];
	proposals: ReportProposal[];
	skipped: string[];
}

export const SEVERITIES: readonly Severity[] = ["error", "warning", "note"];

export function bySeverity(findings: readonly ReportFinding[]): ReportFinding[] {
	return [...findings].sort(
		(a, b) =>
			SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
			b.buffers - a.buffers ||
			compareText(a.rule, b.rule) ||
			compareText(a.subject, b.subject) ||
			compareText(a.hint, b.hint),
	);
}

export function countBySeverity(findings: readonly ReportFinding[]): Record<Severity, number> {
	return {
		error: findings.filter(({ severity }) => severity === "error").length,
		warning: findings.filter(({ severity }) => severity === "warning").length,
		note: findings.filter(({ severity }) => severity === "note").length,
	};
}

export function findingLine(finding: ReportFinding): string {
	const where = finding.location ? ` at ${finding.location.replace(/`/g, "")}` : "";
	const node = finding.node ? ` on ${finding.node}` : "";

	return `\`${finding.rule}\` (${finding.subject})${node}${where}: ${finding.hint.replace(/\s+/g, " ")}`;
}

export function verdictLine(verdict: ReportVerdict): string {
	const buffers = `${(verdict.bufferChange * 100).toFixed(1)} % buffers`;
	const time = `${(verdict.timeChange * 100).toFixed(1)} % time`;

	return `**${verdict.decision}** (${verdict.rule}): ${verdict.reason}; ${buffers}, ${time}`;
}

export function fenced(language: string, text: string): string {
	const fence = text.includes("```") ? "````" : "```";

	return `${fence}${language}\n${text}\n${fence}`;
}
