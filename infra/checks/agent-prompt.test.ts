import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generateAll } from "@packages/agents/sync";
import { budgetProblems } from "@packages/agents/token-budget";
import { FICHE_HEADINGS } from "@packages/contract/rule-fiches";

const AGENTS_DIR = join(import.meta.dir, "..", "..", "tools", "agents");
const PROMPT = readFileSync(join(AGENTS_DIR, "sql-optimizer", "prompt.md"), "utf8");

describe("sql-optimizer prompt", () => {
	test("sends the agent to khazad rules for the rule ids of its dossier", () => {
		expect(PROMPT).toContain("khazad rules <rule_id>");
	});

	test("carries no fiche heading: the explanations stay in the fiches", () => {
		const headings = FICHE_HEADINGS.filter((heading) => new RegExp(`^#{1,6} ${heading}$`, "m").test(PROMPT));

		expect(headings).toEqual([]);
	});

	test("the prompt and every generated adapter stay under the token budget", () => {
		expect(budgetProblems(generateAll(AGENTS_DIR))).toEqual([]);
	});
});
