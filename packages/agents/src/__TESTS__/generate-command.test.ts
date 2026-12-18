import { describe, expect, test } from "bun:test";
import type { CommandSpec } from "../command.schema.ts";
import { MARKDOWN_MARKER } from "../generate.ts";
import { generateCommandAdapter } from "../generate-command.ts";

const SPEC: CommandSpec = {
	name: "khazad-probe",
	description: "Probe the database.",
	argumentHint: "[limit]",
	readOnlyCode: true,
};
const PROMPT = "Probe it.\n";

describe("generateCommandAdapter", () => {
	test("claude: a command file with its documented fields and the arguments placeholder", () => {
		const { relativePath, content } = generateCommandAdapter(SPEC, PROMPT, "claude");

		expect(relativePath).toBe("commands/claude/khazad-probe.md");
		expect(content).toContain('description: "Probe the database."');
		expect(content).toContain("argument-hint: [limit]");
		expect(content).toContain("disable-model-invocation: true");
		expect(content).toContain(MARKDOWN_MARKER);
		expect(content).toContain("$ARGUMENTS");
	});

	test("opencode: description only and the arguments placeholder", () => {
		const { relativePath, content } = generateCommandAdapter(SPEC, PROMPT, "opencode");

		expect(relativePath).toBe("commands/opencode/khazad-probe.md");
		expect(content.split("---")[1]).toBe('\ndescription: "Probe the database."\n');
		expect(content).toContain("$ARGUMENTS");
	});

	test("codex: a skill folder with name and description, read only said in the text", () => {
		const { relativePath, content } = generateCommandAdapter(SPEC, PROMPT, "codex");

		expect(relativePath).toBe("commands/codex/khazad-probe/SKILL.md");
		expect(content).toContain("name: khazad-probe");
		expect(content).toContain("never create, edit or delete a file");
		expect(content).not.toContain("$ARGUMENTS");
	});

	test("a command that may edit gets no read only line on codex", () => {
		const { content } = generateCommandAdapter({ ...SPEC, readOnlyCode: false }, PROMPT, "codex");

		expect(content).not.toContain("never create, edit or delete a file");
	});

	test("deterministic", () => {
		expect(generateCommandAdapter(SPEC, PROMPT, "claude")).toEqual(generateCommandAdapter(SPEC, PROMPT, "claude"));
	});
});
