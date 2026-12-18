import { int, ms, truncate } from "@packages/kit/format";
import {
	countBySeverity,
	fenced,
	findingLine,
	otherFindings,
	proposalVerdictLines,
	type ReportModel,
	type ReportProposal,
	type ReportStatement,
	SEVERITIES,
	securityFindings,
	verdictLine,
} from "./report-model.ts";

const PLAN_EXCERPT_LINES = 24;
const QUERY_MAX_CHARS = 600;

const LITERALS_NOTICE =
	"Queries and plan excerpts are copied from the run as recorded: they can contain query literals, review before sharing.";

/**
 * The full markdown report of a run: summary, security findings first (by security-severity band), the
 * other findings by severity, statements with plan excerpts, proposals with verdicts.
 */
export function renderReport(model: ReportModel): string {
	const sections = [
		`# khazad report: ${model.command}`,
		LITERALS_NOTICE,
		summary(model),
		securitySection(model),
		findingsSection(model),
		statementsSection(model.statements),
		proposalsSection(model.proposals),
		skippedSection(model.skipped),
	];

	return `${sections.filter((section) => section !== "").join("\n\n")}\n`;
}

function summary(model: ReportModel): string {
	const counts = countBySeverity(model.findings);
	const rows = SEVERITIES.map((severity) => `| ${severity} | ${counts[severity]} |`);

	return ["## Summary", "", "| Severity | Findings |", "| --- | --- |", ...rows].join("\n");
}

function securitySection(model: ReportModel): string {
	const findings = securityFindings(model.findings);

	if (findings.length === 0) return "";

	return `## Security\n\n${findings.map((finding) => `- **${finding.security}** ${findingLine(finding)}`).join("\n")}`;
}

function findingsSection(model: ReportModel): string {
	const others = otherFindings(model.findings);

	if (others.length === 0) return model.findings.length === 0 ? "## Findings\n\nNo finding." : "";

	const groups = SEVERITIES.flatMap((severity) => {
		const items = others.filter((finding) => finding.severity === severity);

		if (items.length === 0) return [];

		const lines = items.map(
			(finding) => `- ${findingLine(finding)} (${int(finding.buffers)} buffers, ${ms(finding.costMs)})`,
		);

		return [`### ${severity}\n\n${lines.join("\n")}`];
	});

	return `## Findings\n\n${groups.join("\n\n")}`;
}

function statementsSection(statements: readonly ReportStatement[]): string {
	if (statements.length === 0) return "";

	return `## Statements\n\n${statements.map(statementBlock).join("\n\n")}`;
}

function statementBlock(statement: ReportStatement): string {
	const parts = [`### ${statement.label}`, fenced("sql", truncate(statement.query, QUERY_MAX_CHARS))];

	if (statement.verdict) parts.push(verdictLine(statement.verdict));

	if (statement.planExcerpt) parts.push(`Plan excerpt:\n\n${fenced("", excerpt(statement.planExcerpt))}`);

	return parts.join("\n\n");
}

function excerpt(plan: string): string {
	const lines = plan.split("\n");

	if (lines.length <= PLAN_EXCERPT_LINES) return plan;

	return `${lines.slice(0, PLAN_EXCERPT_LINES).join("\n")}\n... ${lines.length - PLAN_EXCERPT_LINES} more plan lines`;
}

function proposalsSection(proposals: readonly ReportProposal[]): string {
	if (proposals.length === 0) return "";

	return `## Proposals\n\n${proposals.map(proposalBlock).join("\n\n")}`;
}

/** One proposal as markdown lines: its label, verdict, DDL and Drizzle fix line. */
function proposalBlock(proposal: ReportProposal): string {
	const title = `### ${proposal.label}${proposal.chosen ? " (winner)" : ""}`;
	const parts = [title, ...proposalVerdictLines(proposal.verdict, true), fenced("sql", proposal.ddl)];

	if (proposal.drizzleLine) parts.push(`Drizzle:\n\n${fenced("ts", proposal.drizzleLine)}`);

	if (proposal.rollout) parts.push(`Rollout: ${proposal.rollout}`);

	if (proposal.renderError) parts.push(`Not rendered with drizzle-kit: ${proposal.renderError}`);

	return parts.join("\n\n");
}

function skippedSection(skipped: readonly string[]): string {
	if (skipped.length === 0) return "";

	return `## Skipped\n\n${skipped.map((reason) => `- ${reason}`).join("\n")}`;
}
