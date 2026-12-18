import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { MARKDOWN_MARKER } from "../generate.ts";
import { expandCommand, readOpencodeAgents, readOpencodeCommands } from "../opencode-plugin.ts";

const GENERATED = resolve(import.meta.dir, "..", "..", "..", "..", "tools", "agents", "generated");

const names = (dir: string) =>
	readdirSync(dir)
		.map((file) => file.replace(/\.md$/, ""))
		.sort();

describe("readOpencodeAgents", () => {
	test("gives every generated agent the fields its adapter file sets", () => {
		const agents = readOpencodeAgents(GENERATED);
		const optimizer = agents.find((agent) => agent.name === "sql-optimizer");

		expect(agents.map((agent) => agent.name)).toEqual(names(join(GENERATED, "opencode")));
		expect(optimizer).toMatchObject({
			mode: "subagent",
			model: { providerID: "claude-agent", id: "opus", variant: "high" },
			permissions: [
				{ action: "edit", resource: "*", effect: "deny" },
				{ action: "subagent", resource: "*", effect: "deny" },
			],
		});
		expect(optimizer?.description).toContain("PostgreSQL");
		expect(optimizer?.system.startsWith("You make queries fast")).toBe(true);
		expect(optimizer?.system).not.toContain(MARKDOWN_MARKER);
	});
});

describe("readOpencodeCommands", () => {
	test("gives every generated command its description and its prompt without the frontmatter", () => {
		const commands = readOpencodeCommands(GENERATED);

		expect(commands.map((command) => command.name)).toEqual(names(join(GENERATED, "commands", "opencode")));
		expect(commands.every((command) => command.description.length > 0)).toBe(true);
		expect(commands.every((command) => !command.template.includes(MARKDOWN_MARKER))).toBe(true);
	});

	test("the typed arguments land where the prompt asks for them, taken literally", () => {
		expect(expandCommand("Do it.\n\n$ARGUMENTS\n", "5 $& orders")).toBe("Do it.\n\n5 $& orders\n");
	});
});
