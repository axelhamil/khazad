import {
	bySeverity,
	countBySeverity,
	findingLine,
	proposalVerdictLines,
	type ReportModel,
	type ReportProposal,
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
 * The short PR comment of a run: marker, one headline, collapsible findings and proposals.
 * Contract: never exceeds `cap` bytes; the findings that do not fit are counted in `omitted` and
 * named in a notice. It carries no plan excerpt and no parameter, only hints and verdicts.
 */
export function renderPrComment(model: ReportModel, cap: number = PR_COMMENT_MAX_BYTES): PrComment {
	const head = `${PR_COMMENT_MARKER}\n## khazad: ${headline(model)}\n`;
	const proposals = proposalsDetails(model.proposals);
	const findings = findingLines(model);
	const budget = cap - size(head) - size(proposals) - FRAME_BYTES;
	const fitted = fit(findings, budget);
	const notice = fitted.omitted > 0 ? omittedNotice(fitted.omitted) : "";
	const body = [head, findingsDetails(fitted.lines, findings.length, notice), proposals].filter((part) => part !== "");

	return { markdown: `${body.join("\n")}\n`, omitted: fitted.omitted };
}

function headline(model: ReportModel): string {
	const counts = countBySeverity(model.findings);
	const total = model.findings.length;

	if (total === 0) return `no finding on the ${model.command} run`;

	return `${total} finding${total === 1 ? "" : "s"} on the ${model.command} run (${counts.error} error, ${counts.warning} warning, ${counts.note} note)`;
}

function findingLines(model: ReportModel): string[] {
	return bySeverity(model.findings).map((finding) => `- **${finding.severity}** ${findingLine(finding)}`);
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

function findingsDetails(lines: readonly string[], total: number, notice: string): string {
	if (total === 0) return "";

	const body = notice === "" ? lines : [...lines, notice];

	return `<details>\n<summary>Findings (${total})</summary>\n\n${body.join("\n")}\n\n</details>\n`;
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
