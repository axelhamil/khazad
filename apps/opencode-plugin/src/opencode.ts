import type { OpencodeAgent, OpencodeModel } from "@packages/agents/opencode-plugin";

/**
 * The part of the OpenCode V2 plugin API khazad uses, written from `@opencode/plugin` 2.6.4
 * (https://opencode.ai/docs/build/plugins/server). Declared here because that package's
 * `Plugin.define` returns its argument unchanged, while depending on it would add its whole tree to
 * every install of the CLI.
 */
export interface OpencodeContext {
	options: Readonly<Record<string, unknown>>;
	agent: { transform: Transform<AgentEditor> };
	command: { transform: Transform<CommandEditor> };
	mcp: { transform: Transform<McpEditor> };
	session: { prompt(input: PromptInput): Promise<unknown> };
	shell: { hook(name: "create.before", callback: (event: ShellEvent) => void): Promise<unknown> };
}

export interface OpencodePlugin {
	id: string;
	setup(context: OpencodeContext): Promise<void>;
}

export interface AgentEditor {
	update(name: string, update: (agent: EditableAgent) => void): void;
}

export interface CommandEditor {
	add(command: CommandDefinition): void;
}

interface McpEditor {
	set(name: string, server: LocalServer): void;
}

export interface LocalServer {
	type: "local";
	command: string[];
}

export interface CommandDefinition {
	name: string;
	description: string;
	execute(invocation: CommandInvocation): Promise<void>;
}

interface CommandInvocation {
	sessionID: string;
	prompt: { text: string };
	delivery: unknown;
}

export interface ShellEvent {
	env: Record<string, string | undefined>;
}

export type EditableAgent = Partial<Omit<OpencodeAgent, "name" | "permissions">> &
	Pick<OpencodeAgent, "permissions"> & {
		model?: OpencodeModel;
	};

type PromptInput = CommandInvocation["prompt"] & Omit<CommandInvocation, "prompt">;

type Transform<Editor> = (callback: (editor: Editor) => void) => Promise<unknown>;
