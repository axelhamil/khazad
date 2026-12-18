import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { write } from "bun";
import { codeCounts, type DocCounts, findWrongCounts } from "./check-docs-count.ts";

const TRUTH: DocCounts = { harnesses: 3, agents: 1, "rule ids": 20, "CLI commands": 12, tickets: 26 };

const FIXTURE: Record<string, string> = {
	"README.md": "Agents for three harnesses, 1 agents dir, 20 rule ids and 12 CLI commands.\n",
	"ROADMAP.md": "intro\n26 tickets, 5 waves. Two harnesses ship first.\n",
	"SECURITY.md": "The server refuses a text that carries two commands.\n",
	"docs/guide.md": "khazad has Twenty rule ids and eleven CLI commands.\n",
	"docs/research/report.md": "We compared four harnesses.\n",
	"docs/plans/old.md": "P0 targets one harness and 2 harnesses later.\n",
	"docs/roadmap/tickets/KZD-01.md": "Adds 2 CLI commands.\n",
	"CHANGELOG.md": "* two harnesses\n",
};

let root = "";

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "khazad-docs-count-"));
	await Promise.all(Object.entries(FIXTURE).map(([path, content]) => write(join(root, path), content)));
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("check-docs-count", () => {
	test("reports each count a doc quotes wrong, outside historical, research and generated docs", () => {
		expect(findWrongCounts(root, Object.keys(FIXTURE), TRUTH)).toEqual([
			{ file: "ROADMAP.md", line: 2, noun: "harnesses", quoted: 2, actual: 3 },
			{ file: "docs/guide.md", line: 1, noun: "CLI commands", quoted: 11, actual: 12 },
		]);
	});

	test("passes docs whose counts match the code", () => {
		expect(findWrongCounts(root, ["README.md", "SECURITY.md"], TRUTH)).toEqual([]);
	});

	test("reads every count from the code of the repo", () => {
		const counts = codeCounts(join(import.meta.dir, "..", ".."));

		expect(counts.harnesses).toBeGreaterThan(0);
		expect(counts.agents).toBeGreaterThan(0);
		expect(counts["rule ids"]).toBeGreaterThan(0);
		expect(counts["CLI commands"]).toBeGreaterThan(0);
		expect(counts.tickets).toBeGreaterThan(0);
	});
});
