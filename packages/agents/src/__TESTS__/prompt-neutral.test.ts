import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findHarnessToolNames, HARNESS_TOOL_DENYLIST } from "../denylist.ts";

const AGENTS_DIR = join(import.meta.dir, "../../../../tools/agents");
const COMMANDS_DIR = join(AGENTS_DIR, "commands");

function promptsIn(dir: string, skipped: readonly string[]): string[] {
	return readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && !skipped.includes(entry.name))
		.map((entry) => join(dir, entry.name, "prompt.md"));
}

const PROMPTS = [...promptsIn(AGENTS_DIR, ["generated", "commands"]), ...promptsIn(COMMANDS_DIR, [])];

describe("harness neutral prompts", () => {
	test("at least one agent source and the three commands exist", () => {
		expect(PROMPTS.length).toBeGreaterThanOrEqual(4);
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
