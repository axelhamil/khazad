import { isSecurityRule } from "./rule-ids.ts";

/** The `##` headings every plan rule fiche carries, in this order. */
export const FICHE_HEADINGS = [
	"Why it is slow",
	"Reading it in the plan",
	"Fix with Drizzle",
	"PostgreSQL versions",
	"Threshold",
	"Sources",
] as const;

/** The `##` headings of a security rule fiche (`SECURITY_RULE_IDS`), in this order: a risk, not a cost. */
export const SECURITY_FICHE_HEADINGS = [
	"Why it is a risk",
	"Reading it in the audit",
	"How to fix",
	"PostgreSQL versions",
	"Threshold",
	"Sources",
] as const;

/** The headings the fiche of a rule id must carry: `SECURITY_FICHE_HEADINGS` for a security rule, else `FICHE_HEADINGS`. */
export function ficheHeadingsOf(id: string): readonly string[] {
	return isSecurityRule(id) ? SECURITY_FICHE_HEADINGS : FICHE_HEADINGS;
}

/** What a fiche says of itself: its `# id`, its one line summary and its `##` headings in order. */
export interface ParsedFiche {
	id: string | undefined;
	summary: string | undefined;
	headings: string[];
}

const TITLE = /^# (.+)$/;
const HEADING = /^## (.+)$/;
const SOURCE_URL = /https:\/\/\S+/;

/**
 * Reads the structure of a rule fiche: `# <id>`, a one line summary paragraph, then `## ` sections.
 * Contract: pure and total, a text that is no fiche gives `undefined` fields and no headings.
 */
export function parseFiche(text: string): ParsedFiche {
	const lines = text.split("\n");
	const titleIndex = lines.findIndex((line) => TITLE.test(line));
	const id = TITLE.exec(lines[titleIndex] ?? "")?.[1]?.trim();
	const afterTitle = titleIndex === -1 ? [] : lines.slice(titleIndex + 1);
	const summaryLines = afterTitle.slice(afterTitle.findIndex((line) => line.trim() !== ""));
	const summary = summaryLines[0] && !summaryLines[0].startsWith("#") ? summaryLines[0].trim() : undefined;
	const headings = lines.flatMap((line) => HEADING.exec(line)?.[1]?.trim() ?? []);

	return { id, summary, headings };
}

/**
 * The problems of a rule catalog, one message each, empty when it is sound: every rule id has a
 * fiche, no fiche lacks a rule id, each fiche is titled with its id, has a one line summary, the
 * headings of `ficheHeadingsOf` in order and an https URL under Sources. `files` maps a file name without its
 * extension to its text. Contract: pure, messages in rule id order then fiche name order.
 */
export function ficheProblems(ruleIds: readonly string[], files: Record<string, string>): string[] {
	const missing = ruleIds.filter((id) => files[id] === undefined).map((id) => `${id}: no fiche docs/rules/${id}.md`);
	const stray = Object.keys(files)
		.filter((name) => !ruleIds.includes(name))
		.sort()
		.map((name) => `${name}: docs/rules/${name}.md matches no rule id of RULE_IDS`);
	const malformed = ruleIds.flatMap((id) => ficheProblemsOf(id, files[id]));

	return [...missing, ...stray, ...malformed];
}

function ficheProblemsOf(id: string, text: string | undefined): string[] {
	if (text === undefined) return [];

	const parsed = parseFiche(text);
	const problems: string[] = [];

	if (parsed.id !== id) problems.push(`${id}: the title must be "# ${id}", found "# ${parsed.id ?? ""}"`);

	if (!parsed.summary) problems.push(`${id}: a one line summary must follow the title`);

	const headings = ficheHeadingsOf(id);

	if (parsed.headings.join("\n") !== headings.join("\n"))
		problems.push(`${id}: headings must be ${headings.map((heading) => `"${heading}"`).join(", ")} in this order`);

	if (!SOURCE_URL.test(sectionText(text, "Sources")))
		problems.push(`${id}: the Sources section must hold at least one https URL`);

	return problems;
}

function sectionText(text: string, heading: string): string {
	const start = text.indexOf(`\n## ${heading}\n`);

	if (start === -1) return "";

	const rest = text.slice(start + 1);
	const next = rest.indexOf("\n## ", 1);

	return next === -1 ? rest : rest.slice(0, next);
}
