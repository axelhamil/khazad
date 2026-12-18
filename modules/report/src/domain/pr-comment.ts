import {
	countBySeverity,
	findingLine,
	otherFindings,
	proposalVerdictLines,
	type ReportModel,
	type ReportProposal,
	securityFindings,
} from "./report-model.ts";

/** First line of every PR comment: what an upsert looks for to update the comment instead of adding one. */
export const PR_COMMENT_MARKER = "<!-- khazad-report -->";

/** Byte cap of a PR comment, under GitHub's 65 536 character limit with room for the notice. */
export const PR_COMMENT_MAX_BYTES = 60_000;

const PROPOSALS_MAX_BYTES = 12_000;
const FRAME_BYTES = 600;

export interface PrComment {
	markdown: string;
	omitted: number;
}

function size(text: string): number {
	return new TextEncoder().encode(text).length;
}

/**
 * The short PR comment of a run: marker, one headline, security findings (open), then collapsible
 * findings and proposals. Contract: never exceeds `cap` bytes; security lines take the budget first,
 * so the cap drops other findings before them; what does not fit is counted in `omitted` and named in
 * a notice. It carries no plan excerpt and no parameter, only hints and verdicts.
 */
export function renderPrComment(model: ReportModel, cap: number = PR_COMMENT_MAX_BYTES): PrComment {
	const head = `${PR_COMMENT_MARKER}\n## khazad: ${headline(model)}\n`;
	const proposals = proposalsDetails(model.proposals);
	const security = securityFindings(model.findings).map(
		(finding) => `- **${finding.security}** ${findingLine(finding)}`,
	);
	const findings = otherFindings(model.findings).map((finding) => `- **${finding.severity}** ${findingLine(finding)}`);
	const budget = cap - size(head) - size(proposals) - FRAME_BYTES;
	const fittedSecurity = fit(security, budget);
	const fitted = fit(findings, budget - size(fittedSecurity.lines.join("\n")) - FRAME_BYTES);
	const omitted = fittedSecurity.omitted + fitted.omitted;
	const notice = omitted > 0 ? omittedNotice(omitted) : "";
	const body = [
		head,
		details("Security", fittedSecurity.lines, security.length, findings.length === 0 ? notice : "", " open"),
		details("Findings", fitted.lines, findings.length, notice, ""),
		proposals,
	].filter((part) => part !== "");

	return { markdown: `${body.join("\n")}\n`, omitted };
}

function headline(model: ReportModel): string {
	const counts = countBySeverity(model.findings);
	const total = model.findings.length;

	if (total === 0) return `no finding on the ${model.command} run`;

	return `${total} finding${total === 1 ? "" : "s"} on the ${model.command} run (${counts.error} error, ${counts.warning} warning, ${counts.note} note)`;
}

function fit(lines: readonly string[], budget: number): { lines: string[]; omitted: number } {
	const kept: string[] = [];
	let used = 0;

	for (const line of lines) {
		const next = used + size(line) + 1;

		if (next > budget) break;

		kept.push(line);
		used = next;
	}

	return { lines: kept, omitted: lines.length - kept.length };
}

function omittedNotice(omitted: number): string {
	return `- ${omitted} more findings not shown (comment size cap), run \`khazad report\` on the run file for the full list.`;
}

function details(title: string, lines: readonly string[], total: number, notice: string, open: string): string {
	if (total === 0) return "";

	const body = notice === "" ? lines : [...lines, notice];

	return `<details${open}>\n<summary>${title} (${total})</summary>\n\n${body.join("\n")}\n\n</details>\n`;
}

function proposalsDetails(proposals: readonly ReportProposal[]): string {
	if (proposals.length === 0) return "";

	const lines: string[] = [];
	let used = 0;

	for (const proposal of proposals) {
		const line = proposalLine(proposal);

		if (used + size(line) > PROPOSALS_MAX_BYTES) break;

		lines.push(line);
		used += size(line);
	}

	const hidden = proposals.length - lines.length;
	const notice = hidden > 0 ? `\n- ${hidden} more proposals not shown (comment size cap).` : "";

	return `<details>\n<summary>Proposals (${proposals.length})</summary>\n\n${lines.join("\n")}${notice}\n\n</details>\n`;
}

function proposalLine(proposal: ReportProposal): string {
	const drizzle = proposal.drizzleLine ? `\n  Drizzle: \`${proposal.drizzleLine.replace(/`/g, "")}\`` : "";

	const verdict = proposalVerdictLines(proposal.verdict, false).join("\n  ");

	return `- ${proposal.chosen ? "**winner** " : ""}\`${proposal.ddl.replace(/`/g, "")}\`\n  ${verdict}${drizzle}`;
}
