import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { KHAZAD_AGENT_ENV } from "@packages/agents/headless";
import { spawnSync } from "bun";
import type { CommandDefinition, EditableAgent, LocalServer, OpencodeContext, ShellEvent } from "../opencode.ts";
import plugin from "../plugin.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..", "..");
const USER_RULE = { action: "bash", resource: "*", effect: "ask" } as const;

async function load(env: ShellEvent["env"] = { PATH: "/usr/bin" }, options: OpencodeContext["options"] = {}) {
	const agents = new Map<string, EditableAgent>();
	const commands = new Map<string, CommandDefinition>();
	const servers = new Map<string, LocalServer>();
	const prompts: unknown[] = [];
	const shell: ShellEvent = { env };

	const context: OpencodeContext = {
		options,
		agent: {
			transform: async (callback) =>
				callback({
					update: (name, update) => {
						const agent: EditableAgent = agents.get(name) ?? { permissions: [USER_RULE] };

						update(agent);
						agents.set(name, agent);
					},
				}),
		},
		command: {
			transform: async (callback) => callback({ add: (command) => void commands.set(command.name, command) }),
		},
		mcp: { transform: async (callback) => callback({ set: (name, server) => void servers.set(name, server) }) },
		session: { prompt: async (input) => prompts.push(input) },
		shell: { hook: async (_name, callback) => callback(shell) },
	};

	await plugin.setup(context);

	return { agents, commands, servers, prompts, shell };
}

describe("the OpenCode plugin", () => {
	test("registers both agents as subagents that cannot edit, on top of the rules already there", async () => {
		const { agents } = await load();

		expect([...agents.keys()]).toEqual(["sql-optimizer", "sql-verifier"]);

		for (const agent of agents.values()) {
			expect(agent.mode).toBe("subagent");
			expect(agent.permissions).toEqual([
				USER_RULE,
				{ action: "edit", resource: "*", effect: "deny" },
				{ action: "subagent", resource: "*", effect: "deny" },
			]);
		}
	});

	test("sets no model by default, so each user's own provider runs the agents", async () => {
		const { agents } = await load();

		expect([...agents.values()].some((agent) => "model" in agent)).toBe(false);
	});

	test("the model option sets the model of both agents", async () => {
		const { agents } = await load(undefined, { model: "openrouter/acme/big#high" });
		const model = { providerID: "openrouter", id: "acme/big", variant: "high" };

		expect([...agents.values()].map((agent) => agent.model)).toEqual([model, model]);
	});

	test.each(["opus", 5])("refuses the model option %p with the expected form", async (model) => {
		expect(load(undefined, { model })).rejects.toThrow("provider/model");
	});

	test("declares no MCP server by default: the agents already measure with the khazad command", async () => {
		const { servers } = await load();

		expect([...servers]).toEqual([]);
	});

	test.each([
		[true, ["mcp"]],
		["allow-writes", ["mcp", "--allow-writes"]],
	])("the mcp option %p declares the server of the plugin's own khazad", async (mcp, args) => {
		const { servers } = await load(undefined, { mcp });

		expect([...servers]).toEqual([["khazad", { type: "local", command: [resolve(ROOT, "bin", "khazad"), ...args] }]]);
	});

	test.each(["yes", false, 1])("refuses the mcp option %p with the expected values", async (mcp) => {
		expect(load(undefined, { mcp })).rejects.toThrow("allow-writes");
	});

	test("a command prompts the session it was typed in, with its arguments", async () => {
		const { commands, prompts } = await load();

		await commands.get("khazad-slow")?.execute({ sessionID: "ses_1", prompt: { text: "top 3" }, delivery: "queue" });

		expect(prompts).toEqual([
			{ sessionID: "ses_1", delivery: "queue", text: expect.stringMatching(/khazad statements[\s\S]*\ntop 3$/) },
		]);
	});

	test("khazad in the agent's shell is the one shipped with the plugin", async () => {
		const { shell } = await load();
		const found = Bun.which("khazad", { PATH: shell.env.PATH ?? "" });
		const help = spawnSync([found ?? "", "--help"]);

		expect(found).toBe(resolve(ROOT, "bin", "khazad"));
		expect(shell.env.PATH?.endsWith(":/usr/bin")).toBe(true);
		expect(help.stdout.toString()).toContain("khazad install");
	});

	test("leaves the PATH of a session khazad autopilot spawned: its own khazad carries the database", async () => {
		const { shell } = await load({ PATH: "/run/agent:/usr/bin", [KHAZAD_AGENT_ENV]: "opencode" });

		expect(shell.env.PATH).toBe("/run/agent:/usr/bin");
	});
});
