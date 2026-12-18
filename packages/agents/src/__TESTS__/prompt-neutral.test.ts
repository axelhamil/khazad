import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findHarnessToolNames, HARNESS_TOOL_DENYLIST } from "../denylist.ts";

const AGENTS_DIR = join(import.meta.dir, "../../../../tools/agents");
const PROMPTS = readdirSync(AGENTS_DIR, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() && entry.name !== "generated")
	.map((entry) => join(AGENTS_DIR, entry.name, "prompt.md"));

describe("harness neutral prompts", () => {
	test("at least one agent source exists", () => {
		expect(PROMPTS.length).toBeGreaterThan(0);
	});

	test.each(PROMPTS)("%s contains no entry of HARNESS_TOOL_DENYLIST", (path) => {
		expect(findHarnessToolNames(readFileSync(path, "utf8"))).toEqual([]);
	});

	test("a tool name is found as a word or a prefix, not inside a longer word", () => {
		expect(
			findHarnessToolNames("Run Bash, then mcp__context7 and tools.context7. Writes are fine, Reading too."),
		).toEqual(["Bash", "mcp__", "tools."]);
	});

	test.each([...HARNESS_TOOL_DENYLIST])("%s is found when a text names it", (entry) => {
		expect(findHarnessToolNames(`then (${entry}) runs`)).toContain(entry);
	});
});
