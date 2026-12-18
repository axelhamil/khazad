import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { parseFiche } from "@packages/contract/rule-fiches";
import { RULE_IDS, type RuleId } from "@packages/contract/rule-ids";
import type { Command } from "@packages/kit/command";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { PACKAGE_ROOT } from "../package-root.ts";

const FICHES_DIR = join(PACKAGE_ROOT, "docs", "rules");

/**
 * `khazad rules [rule_id]`: lists the finding rule ids with one line each, or prints the fiche of
 * one (why it is slow, how to read it, the Drizzle fix, version notes, threshold). Never opens a
 * database session; the fiches are `docs/rules/<rule_id>.md` of the checkout or the installed package.
 */
export const rulesCommand: Command<unknown> = {
	name: "rules",
	usage: "rules [rule_id]",
	summary: "explain the finding rules: the list, or the fiche of one rule id",
	options: {},
	help: [
		"  rule_id      a rule id as printed in findings and by --fail-on; without it, every id with a one line summary",
		"  no database: nothing is measured or opened",
	].join("\n"),
	run: async ({ positionals }) => {
		const [id, ...extra] = positionals;

		if (id === undefined) return listRules();

		if (extra.length > 0) throw new UsageError(`usage: khazad ${rulesCommand.usage}`);

		return showRule(parseRuleId(id));
	},
};

function listRules() {
	const rules = RULE_IDS.map((id) => ({ id, summary: summaryOf(id, readFiche(id)) }));
	const width = Math.max(...RULE_IDS.map((id) => id.length));
	const text = rules.map(({ id, summary }) => `${id.padEnd(width)}  ${summary}`).join("\n");

	return { text, json: { rules } satisfies CommandResult<"rules"> };
}

function showRule(id: RuleId) {
	const markdown = readFiche(id);

	return {
		text: markdown,
		json: { id, summary: summaryOf(id, markdown), markdown } satisfies CommandResult<"rules">,
	};
}

function parseRuleId(value: string): RuleId {
	const id = RULE_IDS.find((candidate) => candidate === value);

	if (!id) throw new UsageError(`unknown rule id "${value}". Valid ids: ${RULE_IDS.join(", ")}.`);

	return id;
}

function readFiche(id: RuleId): string {
	try {
		return readFileSync(join(FICHES_DIR, `${id}.md`), "utf8");
	} catch {
		throw new KhazadError(
			`the fiche of ${id} is missing: docs/rules/${id}.md (reinstall khazad or run from a checkout).`,
		);
	}
}

function summaryOf(id: RuleId, markdown: string): string {
	const summary = parseFiche(markdown).summary;

	if (!summary) throw new KhazadError(`the fiche docs/rules/${id}.md has no one line summary.`);

	return summary;
}
