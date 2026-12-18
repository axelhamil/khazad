import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	claudeAgentDefinitions,
	type HeadlessAgent,
	type HeadlessCli,
	headlessCommand,
	KHAZAD_AGENT_ENV,
	KHAZAD_AGENT_URL_ENV,
	KHAZAD_AGENT_WRITE_ENV,
	parseHeadlessOutput,
} from "@packages/agents/headless";
import { KhazadError } from "@packages/kit/errors";
import type { AgentCli, AgentQuestion, AgentReply } from "../application/ports/agent-cli.port.ts";

export type Environment = Record<string, string | undefined>;

export interface AgentProcessOptions {
	cli: HeadlessCli;
	model?: string;
	agentFiles: Record<HeadlessAgent, string>;
	env: Environment;
	cwd: string;
	agentDir: string;
	readDirs: string[];
	khazad: readonly string[];
	url: string;
}

interface AgentDir {
	agentsFile?: string;
	shell?: string;
}

interface Finished {
	stdout: string;
	stderr: string;
	code: number;
	timedOut: boolean;
}

const TIMEOUT_MINUTES = 30;
const TICK_MS = 1_000;
const STDERR_CHARS = 500;

export function onPath(bin: string, env: Environment): string | null {
	return Bun.which(bin, { PATH: env.PATH ?? "" });
}

export function agentProcess(options: AgentProcessOptions): AgentCli {
	const agentDir = prepareAgentDir(options);

	return { name: options.cli, model: options.model, ask: (question) => ask(options, agentDir, question) };
}

function prepareAgentDir(options: AgentProcessOptions): AgentDir {
	mkdirSync(options.agentDir, { recursive: true });
	writeScript(join(options.agentDir, "khazad"), [
		`export ${KHAZAD_AGENT_ENV}=${shellQuote(options.cli)}`,
		`exec ${options.khazad.map(shellQuote).join(" ")} "$@"`,
	]);

	return options.cli === "claude" ? { agentsFile: writeAgentsFile(options) } : { shell: writeRestrictedShell(options) };
}

function writeRestrictedShell({ agentDir, env }: AgentProcessOptions): string {
	const directory = join(agentDir, "shell");
	const shell = join(directory, "bash");
	const startup = join(directory, "startup");

	mkdirSync(directory, { recursive: true });
	writeFileSync(startup, `readonly ${KHAZAD_AGENT_ENV} ${KHAZAD_AGENT_URL_ENV} ${KHAZAD_AGENT_WRITE_ENV}\n`);
	writeScript(shell, [
		`export BASH_ENV=${shellQuote(startup)}`,
		`exec ${shellQuote(onPath("bash", env) ?? "/bin/bash")} --restricted "$@"`,
	]);

	return shell;
}

function writeAgentsFile(options: AgentProcessOptions): string {
	const file = join(options.agentDir, "claude-agents.json");
	const agents = Object.entries(options.agentFiles).map(([name, path]) => ({ name, text: readFileSync(path, "utf8") }));

	writeFileSync(file, `${claudeAgentDefinitions(agents, options.model)}\n`);

	return file;
}

function writeScript(path: string, lines: readonly string[]): void {
	writeFileSync(path, `${["#!/bin/sh", ...lines].join("\n")}\n`);
	chmodSync(path, 0o755);
}

function shellQuote(arg: string): string {
	return `'${arg.replaceAll("'", `'\\''`)}'`;
}

async function ask(options: AgentProcessOptions, agentDir: AgentDir, question: AgentQuestion): Promise<AgentReply> {
	const call = headlessCommand({
		cli: options.cli,
		agent: question.agent,
		prompt: question.prompt,
		model: options.model,
		readDirs: options.readDirs,
		...agentDir,
	});
	const [bin = options.cli, ...args] = call.argv;
	const child = Bun.spawn([onPath(bin, options.env) ?? bin, ...args], {
		cwd: options.cwd,
		env: childEnv(options, question, call.env),
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});

	return replyOf(options.cli, question.agent, await finished(child, question.onTick));
}

async function finished(
	child: Bun.Subprocess<"ignore", "pipe", "pipe">,
	onTick: AgentQuestion["onTick"],
): Promise<Finished> {
	const stopTicking = ticking(onTick);
	const deadline = { passed: false };
	const timer = setTimeout(() => {
		deadline.passed = true;
		child.kill();
	}, TIMEOUT_MINUTES * 60_000);

	try {
		const [stdout, stderr, code] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);

		return { stdout, stderr, code, timedOut: deadline.passed };
	} finally {
		clearTimeout(timer);
		stopTicking();
	}
}

function childEnv(options: AgentProcessOptions, { writes }: AgentQuestion, extra: Record<string, string>): Environment {
	return {
		...options.env,
		...extra,
		PATH: `${options.agentDir}:${options.env.PATH ?? ""}`,
		[KHAZAD_AGENT_ENV]: options.cli,
		[KHAZAD_AGENT_URL_ENV]: options.url,
		[KHAZAD_AGENT_WRITE_ENV]: writes ? "1" : "0",
	};
}

function ticking(onTick: (seconds: number) => void): () => void {
	const started = Date.now();
	const timer = setInterval(() => onTick(Math.round((Date.now() - started) / 1_000)), TICK_MS);

	onTick(0);

	return () => clearInterval(timer);
}

function replyOf(cli: HeadlessCli, agent: HeadlessAgent, run: Finished): AgentReply {
	if (run.timedOut)
		throw new KhazadError(`${cli} ${agent} gave no answer within ${TIMEOUT_MINUTES} min and was stopped.`);

	const answer = parseHeadlessOutput(cli, run.stdout);

	if (run.code === 0 && !answer.error) return { text: answer.text, usage: answer.usage };

	const detail = [run.stderr.trim().slice(-STDERR_CHARS), answer.error].filter(Boolean).join("; ");

	throw new KhazadError(`${cli} ${agent} failed (exit ${run.code}): ${detail}`);
}
