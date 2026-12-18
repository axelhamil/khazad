import { describe, expect, test } from "bun:test";
import { FICHE_HEADINGS, ficheProblems, parseFiche, SECURITY_FICHE_HEADINGS } from "../rule-fiches.ts";

function section(heading: string): string {
	return `## ${heading}\n\n${heading === "Sources" ? "https://example.com/doc" : `Text of ${heading}.`}\n`;
}

function fiche(id: string, headings: readonly string[] = FICHE_HEADINGS): string {
	const sections = headings.map(section).join("\n");

	return `# ${id}\n\nOne line about ${id}.\n\n${sections}`;
}

describe("parseFiche", () => {
	test("reads the id, the one line summary and the sections in order", () => {
		const parsed = parseFiche(fiche("sort_spills_to_disk"));

		expect(parsed.id).toBe("sort_spills_to_disk");
		expect(parsed.summary).toBe("One line about sort_spills_to_disk.");
		expect(parsed.headings).toEqual([...FICHE_HEADINGS]);
	});

	test("a text with no title has no id and no summary", () => {
		expect(parseFiche("no title here")).toEqual({ id: undefined, summary: undefined, headings: [] });
	});
});

describe("ficheProblems", () => {
	test("a security rule fiche carries the security headings, not the plan ones", () => {
		const rule = "security_definer_search_path";

		expect(ficheProblems([rule], { [rule]: fiche(rule, SECURITY_FICHE_HEADINGS) })).toEqual([]);
		expect(ficheProblems([rule], { [rule]: fiche(rule) })).toEqual([
			`${rule}: headings must be ${SECURITY_FICHE_HEADINGS.map((heading) => `"${heading}"`).join(", ")} in this order`,
		]);
	});

	test("is empty when every rule id has one well formed fiche", () => {
		const files = { rule_a: fiche("rule_a"), rule_b: fiche("rule_b") };

		expect(ficheProblems(["rule_a", "rule_b"], files)).toEqual([]);
	});

	test("reports a rule id with no fiche", () => {
		expect(ficheProblems(["rule_a", "fake_rule"], { rule_a: fiche("rule_a") })).toEqual([
			"fake_rule: no fiche docs/rules/fake_rule.md",
		]);
	});

	test("reports a fiche with no rule id", () => {
		expect(ficheProblems(["rule_a"], { rule_a: fiche("rule_a"), stray: fiche("stray") })).toEqual([
			"stray: docs/rules/stray.md matches no rule id of RULE_IDS",
		]);
	});

	test("reports a title that is not the file name", () => {
		expect(ficheProblems(["rule_a"], { rule_a: fiche("rule_b") })).toEqual([
			'rule_a: the title must be "# rule_a", found "# rule_b"',
		]);
	});

	test("reports a missing summary line", () => {
		const text = `# rule_a\n\n${FICHE_HEADINGS.map(section).join("\n")}`;

		expect(ficheProblems(["rule_a"], { rule_a: text })).toEqual(["rule_a: a one line summary must follow the title"]);
	});

	test("reports headings that are missing, renamed or out of order", () => {
		const reordered = [...FICHE_HEADINGS].reverse();

		expect(ficheProblems(["rule_a"], { rule_a: fiche("rule_a", reordered) })).toEqual([
			`rule_a: headings must be ${FICHE_HEADINGS.map((heading) => `"${heading}"`).join(", ")} in this order`,
		]);
	});

	test("reports a fiche with no source link", () => {
		const text = fiche("rule_a").replace("https://example.com/doc", "none");

		expect(ficheProblems(["rule_a"], { rule_a: text })).toEqual([
			"rule_a: the Sources section must hold at least one https URL",
		]);
	});
});
