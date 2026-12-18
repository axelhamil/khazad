import { delimiter, join } from "node:path";
import { KHAZAD_AGENT_ENV } from "@packages/agents/headless";
import {
	expandCommand,
	type OpencodeAgent,
	type OpencodeCommand,
	readOpencodeAgents,
	readOpencodeCommands,
} from "@packages/agents/opencode-plugin";
import { findPackageRoot } from "@packages/agents/package-root";
import type { AgentEditor, CommandEditor, OpencodeContext, OpencodePlugin, ShellEvent } from "./opencode.ts";

const PACKAGE_ROOT = findPackageRoot(import.meta.dir);
const GENERATED_DIR = join(PACKAGE_ROOT, "tools", "agents", "generated");
const BIN_DIR = join(PACKAGE_ROOT, "bin");

const plugin: OpencodePlugin = { id: "khazad", setup };

export default plugin;

async function setup(context: OpencodeContext): Promise<void> {
	const agents = readOpencodeAgents(GENERATED_DIR);
	const commands = readOpencodeCommands(GENERATED_DIR);

	await context.agent.transform((editor) => registerAgents(editor, agents));
	await context.command.transform((editor) => registerCommands(editor, commands, context));
	await context.shell.hook("create.before", putKhazadOnPath);
}

function registerAgents(editor: AgentEditor, agents: OpencodeAgent[]): void {
	for (const { name, permissions, ...fields } of agents)
		editor.update(name, (agent) => {
			Object.assign(agent, fields);
			agent.permissions.push(...permissions);
		});
}

function registerCommands(editor: CommandEditor, commands: OpencodeCommand[], context: OpencodeContext): void {
	for (const { name, description, template } of commands)
		editor.add({
			name,
			description,
			execute: async ({ sessionID, prompt, delivery }) => {
				await context.session.prompt({ ...prompt, sessionID, delivery, text: expandCommand(template, prompt.text) });
			},
		});
}

function putKhazadOnPath(event: ShellEvent): void {
	const env = { ...process.env, ...event.env };

	if (env[KHAZAD_AGENT_ENV]) return;

	event.env.PATH = [BIN_DIR, env.PATH].filter(Boolean).join(delimiter);
}
