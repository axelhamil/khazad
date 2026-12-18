import type { HeadlessAgent, HeadlessUsage } from "@packages/agents/headless";

/** One question to an installed agent: its task, and a callback told the elapsed seconds while it thinks. */
export interface AgentQuestion {
	agent: HeadlessAgent;
	prompt: string;
	onTick(seconds: number): void;
}

/** The final text of an agent and the tokens and cost its CLI reported. */
export interface AgentReply {
	text: string;
	usage: HeadlessUsage;
}

/** An agent CLI the engine spawns headless at a hook. */
export interface AgentCli {
	readonly name: string;
	readonly model?: string;
	/** Contract: throws a `KhazadError` when the CLI fails, times out or reports an error. */
	ask(question: AgentQuestion): Promise<AgentReply>;
}
