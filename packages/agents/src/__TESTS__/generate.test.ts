import { describe, expect, test } from "bun:test";
import { type AgentSpec, AgentSpecSchema } from "../agent.schema.ts";
import { CODEX_MODEL_BY_TIER, generateAdapter, HARNESSES } from "../generate.ts";

const SPEC: AgentSpec = {
	name: "sql-optimizer",
	description: "Use this agent when a query is slow.",
	model: { tier: "opus", effort: "high" },
	color: "cyan",
	readOnlyCode: true,
	denied: ["edit", "spawn-subagents"],
};

const PROMPT = 'You make queries fast.\n\nA `sql\\`lower(x)\\`` template and a """ triple quote survive.\n';

function frontmatter(content: string): unknown {
	const match = /^---\n([\s\S]*?)\n---\n/.exec(content);

	if (!match?.[1]) throw new Error("no frontmatter");

	return Bun.YAML.parse(match[1]);
}

describe("generateAdapter", () => {
	test("claude adapter has model, effort and disallowedTools from the spec", () => {
		const adapter = generateAdapter(SPEC, PROMPT, "claude");

		expect(adapter.relativePath).toBe("claude/sql-optimizer.md");
		expect(frontmatter(adapter.content)).toEqual({
			name: "sql-optimizer",
			description: "Use this agent when a query is slow. It works on Opus.",
			model: "opus",
			effort: "high",
			color: "cyan",
			disallowedTools: "Edit, Write, NotebookEdit, Agent",
		});
		expect(adapter.content.endsWith(PROMPT)).toBe(true);
		expect(adapter.content).toMatchSnapshot();
	});

	test("opencode adapter is mode subagent with model claude-agent/opus#high and denies edit and task", () => {
		const adapter = generateAdapter(SPEC, PROMPT, "opencode");

		expect(adapter.relativePath).toBe("opencode/sql-optimizer.md");
		expect(frontmatter(adapter.content)).toEqual({
			description: "Use this agent when a query is slow. It works on Opus.",
			mode: "subagent",
			model: "claude-agent/opus#high",
			permissions: [
				{ action: "edit", resource: "*", effect: "deny" },
				{ action: "subagent", resource: "*", effect: "deny" },
			],
		});
		expect(adapter.content).toContain(PROMPT);
		expect(adapter.content).toContain('tools["context7"]["query-docs"]');
		expect(adapter.content).toMatchSnapshot();
	});

	test("codex adapter is valid TOML with name, description, developer_instructions, model", () => {
		const adapter = generateAdapter(SPEC, PROMPT, "codex");
		const parsed = Bun.TOML.parse(adapter.content);

		expect(adapter.relativePath).toBe("codex/sql-optimizer.toml");
		expect(parsed).toMatchObject({
			name: "sql_optimizer",
			description: SPEC.description,
			model: CODEX_MODEL_BY_TIER.opus.model,
			model_reasoning_effort: "high",
		});
		expect(Reflect.get(parsed, "developer_instructions")).toStartWith(PROMPT);
		expect(Reflect.get(parsed, "developer_instructions")).toContain("never create, edit or delete a file");
		expect(Reflect.get(parsed, "developer_instructions")).toContain("Never spawn subagents");
		expect(adapter.content).toMatchSnapshot();
	});

	test("codex keeps the effort a tier fixes, whatever the spec says", () => {
		const parsed = Bun.TOML.parse(
			generateAdapter({ ...SPEC, model: { tier: "haiku", effort: "low" } }, PROMPT, "codex").content,
		);

		expect(parsed).toMatchObject({ model: "gpt-6-luna", model_reasoning_effort: "high" });
	});

	test("generation is deterministic: two runs give identical bytes", () => {
		for (const harness of HARNESSES) {
			expect(generateAdapter(SPEC, PROMPT, harness)).toEqual(generateAdapter(SPEC, PROMPT, harness));
		}
	});
});

describe("AgentSpecSchema", () => {
	test("agent.json with tier gpt or an unknown denied capability is rejected by the schema", () => {
		expect(AgentSpecSchema.safeParse(SPEC).success).toBe(true);
		expect(AgentSpecSchema.safeParse({ ...SPEC, model: { tier: "gpt", effort: "high" } }).success).toBe(false);
		expect(AgentSpecSchema.safeParse({ ...SPEC, denied: ["edit", "network"] }).success).toBe(false);
	});
});
