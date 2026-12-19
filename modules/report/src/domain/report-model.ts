import { compareText } from "@packages/kit/values";

export type Severity = "error" | "warning" | "note";

type SecurityBand = "critical" | "high" | "medium" | "low";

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
	security?: SecurityBand;
}

export interface ReportPlan {
	text: string;
	hiddenLines: number;
}

export interface ReportStatement {
	label: string;
	query: string;
	plan?: ReportPlan;
	verdict?: ReportVerdict;
}

export interface ReportVerification {
	proposed: { decision: string; reason: string };
	verified: string;
	reason: string;
	counterexample?: { scenario: string; check: string; params: unknown[]; evidence: string };
}

export interface ReportProposal {
	label: string;
	ddl: string;
	verdict: ReportVerdict | ReportVerification;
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

const SECURITY_BANDS: readonly SecurityBand[] = ["critical", "high", "medium", "low"];

export function securityFindings(findings: readonly ReportFinding[]): ReportFinding[] {
	return findings
		.filter((finding) => finding.security !== undefined)
		.sort(
			(a, b) =>
				bandRank(a) - bandRank(b) ||
				compareText(a.rule, b.rule) ||
				compareText(a.location ?? a.node, b.location ?? b.node) ||
				compareText(a.hint, b.hint),
		);
}

export function otherFindings(findings: readonly ReportFinding[]): ReportFinding[] {
	return bySeverity(findings.filter((finding) => finding.security === undefined));
}

function bandRank(finding: ReportFinding): number {
	return finding.security ? SECURITY_BANDS.indexOf(finding.security) : SECURITY_BANDS.length;
}

function bySeverity(findings: readonly ReportFinding[]): ReportFinding[] {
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

export function proposalVerdictLines(verdict: ReportVerdict | ReportVerification, withParams: boolean): string[] {
	if (!("proposed" in verdict)) return [verdictLine(verdict)];

	const counterexample = verdict.counterexample ? [counterexampleLine(verdict.counterexample, withParams)] : [];

	return [
		`Proposed: **${verdict.proposed.decision}**: ${verdict.proposed.reason}`,
		`Verified: **${verdict.verified}**: ${verdict.reason}`,
		...counterexample,
	];
}

function counterexampleLine(
	counterexample: NonNullable<ReportVerification["counterexample"]>,
	withParams: boolean,
): string {
	const where = `Counterexample: ${counterexample.scenario}, ${counterexample.check}`;

	if (!withParams) return `${where} (parameters and evidence in the full report)`;

	return `${where}, params ${JSON.stringify(counterexample.params)}: ${counterexample.evidence}`;
}

export function fenced(language: string, text: string): string {
	const fence = text.includes("```") ? "````" : "```";

	return `${fence}${language}\n${text}\n${fence}`;
}
