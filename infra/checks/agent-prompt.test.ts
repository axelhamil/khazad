import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generateAll } from "@packages/agents/sync";
import { budgetProblems } from "@packages/agents/token-budget";
import { FICHE_HEADINGS } from "@packages/contract/rule-fiches";

const AGENTS_DIR = join(import.meta.dir, "..", "..", "tools", "agents");
const AGENTS = ["sql-optimizer", "sql-verifier"];

function promptOf(name: string): string {
	return readFileSync(join(AGENTS_DIR, name, "prompt.md"), "utf8");
}

describe("agent prompts", () => {
	test.each(AGENTS)("%s sends the agent to khazad rules for the rule ids it relies on", (name) => {
		expect(promptOf(name)).toMatch(/`(khazad )?rules <rule_id>`/);
	});

	test.each(AGENTS)("%s carries no fiche heading: the explanations stay in the fiches", (name) => {
		const prompt = promptOf(name);
		const headings = FICHE_HEADINGS.filter((heading) => new RegExp(`^#{1,6} ${heading}$`, "m").test(prompt));

		expect(headings).toEqual([]);
	});

	test("sql-verifier starts from khazad verify and outputs the contract's VerifierVerdict", () => {
		const prompt = promptOf("sql-verifier");

		expect(prompt).toContain("khazad verify --json");
		expect(prompt).toContain("VerifierVerdict");
	});

	test("sql-optimizer runs a security pass on every query and never trades its findings for speed", () => {
		const prompt = promptOf("sql-optimizer");

		expect(prompt).toContain("## Security pass");
		expect(prompt).toContain("khazad security");
		expect(prompt).toMatch(/never (traded|trade)/);
	});

	test.each(AGENTS)("%s stops on exit 3 and never works around the guard", (name) => {
		expect(promptOf(name)).toContain("never look for a way around");
	});

	test.each(AGENTS)("%s repeats no paragraph", (name) => {
		const paragraphs = promptOf(name)
			.split("\n\n")
			.filter((paragraph) => paragraph.length > 80);

		expect(paragraphs.filter((paragraph, index) => paragraphs.indexOf(paragraph) !== index)).toEqual([]);
		const leads = paragraphs.map((paragraph) => paragraph.slice(0, 60));

		expect(leads.filter((lead, index) => leads.indexOf(lead) !== index)).toEqual([]);
	});

	test("the prompt and every generated adapter stay under the token budget", () => {
		expect(budgetProblems(generateAll(AGENTS_DIR))).toEqual([]);
	});
});
