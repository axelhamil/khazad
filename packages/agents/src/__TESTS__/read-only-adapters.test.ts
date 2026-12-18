import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentSpecSchema } from "../agent.schema.ts";
import { CODEX_READ_ONLY } from "../generate.ts";

const AGENTS_DIR = join(import.meta.dir, "../../../../tools/agents");
const GENERATED_DIR = join(AGENTS_DIR, "generated");

const READ_ONLY_AGENTS = readdirSync(AGENTS_DIR, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() && !["generated", "commands"].includes(entry.name))
	.map((entry) => AgentSpecSchema.parse(JSON.parse(readFileSync(join(AGENTS_DIR, entry.name, "agent.json"), "utf8"))))
	.filter((spec) => spec.readOnlyCode)
	.map((spec) => spec.name);

function generated(relativePath: string): string {
	return readFileSync(join(GENERATED_DIR, relativePath), "utf8");
}

function frontmatter(content: string): Record<string, unknown> {
	const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
	const parsed: unknown = match?.[1] ? Bun.YAML.parse(match[1]) : undefined;

	if (typeof parsed !== "object" || parsed === null) throw new Error("no frontmatter");

	return { ...parsed };
}

describe("read only agents", () => {
	test("sql-verifier and sql-optimizer are read only on code", () => {
		expect(READ_ONLY_AGENTS).toContain("sql-verifier");
		expect(READ_ONLY_AGENTS).toContain("sql-optimizer");
	});

	test.each(READ_ONLY_AGENTS)("%s: the Claude Code adapter disallows every write and edit tool", (name) => {
		const disallowed = String(frontmatter(generated(`claude/${name}.md`)).disallowedTools).split(", ");

		expect(disallowed).toEqual(expect.arrayContaining(["Edit", "Write", "NotebookEdit", "Agent"]));
	});

	test.each(READ_ONLY_AGENTS)("%s: the OpenCode adapter denies edit and subagents", (name) => {
		const { permissions } = frontmatter(generated(`opencode/${name}.md`));

		expect(permissions).toEqual(
			expect.arrayContaining([
				{ action: "edit", resource: "*", effect: "deny" },
				{ action: "subagent", resource: "*", effect: "deny" },
			]),
		);
	});

	test.each(READ_ONLY_AGENTS)("%s: the Codex adapter states read only in its instructions", (name) => {
		const instructions = Reflect.get(Bun.TOML.parse(generated(`codex/${name}.toml`)), "developer_instructions");

		expect(instructions).toContain(CODEX_READ_ONLY);
		expect(instructions).toContain("Never spawn subagents");
	});
});
