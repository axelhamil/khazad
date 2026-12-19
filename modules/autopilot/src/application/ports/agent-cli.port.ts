import type { HeadlessAgent, HeadlessUsage } from "@packages/agents/headless";

export interface AgentQuestion {
	agent: HeadlessAgent;
	prompt: string;
	writes: boolean;
	onTick(seconds: number): void;
}

export interface AgentReply {
	text: string;
	usage: HeadlessUsage;
}

export interface AgentCli {
	readonly name: string;
	readonly model?: string;
	ask(question: AgentQuestion): Promise<AgentReply>;
}
