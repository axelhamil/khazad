import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ficheHeadingsOf } from "@packages/contract/rule-fiches";
import { RULE_IDS } from "@packages/contract/rule-ids";
import { write } from "bun";
import { catalogProblems } from "./check-rules.ts";

const REPO = join(import.meta.dir, "..", "..");

function fiche(id: string): string {
	const sections = ficheHeadingsOf(id).map(
		(heading) => `## ${heading}\n\n${heading === "Sources" ? "https://example.com/doc" : "text"}\n`,
	);

	return `# ${id}\n\nOne line.\n\n${sections.join("\n")}`;
}

let dir = "";

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "khazad-rules-"));
	await Promise.all(RULE_IDS.map((id) => write(join(dir, `${id}.md`), fiche(id))));
});

afterAll(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("check-rules", () => {
	test("passes the real catalog of the repo", () => {
		expect(catalogProblems(join(REPO, "docs", "rules"), RULE_IDS)).toEqual([]);
	});

	test("passes a directory with one well formed fiche per rule id", () => {
		expect(catalogProblems(dir, RULE_IDS)).toEqual([]);
	});

	test("fails when a rule id has no fiche", () => {
		expect(catalogProblems(dir, [...RULE_IDS, "fake_rule"])).toEqual(["fake_rule: no fiche docs/rules/fake_rule.md"]);
	});

	test("fails on a stray fiche", async () => {
		await write(join(dir, "stray.md"), fiche("stray"));

		expect(catalogProblems(dir, RULE_IDS)).toEqual(["stray: docs/rules/stray.md matches no rule id of RULE_IDS"]);

		await rm(join(dir, "stray.md"));
	});
});
