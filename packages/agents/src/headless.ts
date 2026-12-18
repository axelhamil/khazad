import { existsSync } from "node:fs";
import { join } from "node:path";
import { isObject, type JsonObject } from "@packages/kit/values";
import { type Harness, MARKDOWN_MARKER } from "./generate.ts";

/**
 * The agent CLIs khazad drives headless, in the order `--agent auto` looks for them on `PATH`. Codex is left
 * out: `codex exec` cannot select a custom agent, and its sandbox refuses every socket, the local database's too.
 */
export const HEADLESS_CLIS = ["claude", "opencode"] as const;

/** An agent CLI khazad can spawn headless. */
export type HeadlessCli = (typeof HEADLESS_CLIS)[number];

/** The installed agents a headless call runs. */
export type HeadlessAgent = "sql-optimizer" | "sql-verifier";

/** Env variable khazad sets in every agent it spawns: a khazad run inside it is a harness session. */
export const KHAZAD_AGENT_ENV = "KHAZAD_AUTOPILOT_AGENT";

/** Env variable with the one database URL a khazad run inside a spawned agent may use. */
export const KHAZAD_AGENT_URL_ENV = "KHAZAD_AUTOPILOT_URL";

/** Env variable set to `1` when the statement the spawned agent works on writes: khazad then takes `--write`. */
export const KHAZAD_AGENT_WRITE_ENV = "KHAZAD_AUTOPILOT_WRITE";

/**
 * Flags of every `claude -p` khazad runs: one JSON result on stdout, no session saved, no MCP server
 * (none is passed with `--mcp-config`). Read from `claude --help` and https://code.claude.com/docs/en/headless.
 */
export const CLAUDE_HEADLESS_FLAGS = ["--output-format", "json", "--strict-mcp-config", "--no-session-persistence"];

/**
 * One headless agent call: the CLI, the installed agent, the task, the directories it may read beyond its cwd
 * and, for OpenCode, the `shell` that runs its commands: one that refuses a redirection, which OpenCode's own
 * rules let through (`khazad x > file` matches `khazad *`).
 */
export interface HeadlessCall {
	cli: HeadlessCli;
	agent: HeadlessAgent;
	prompt: string;
	model?: string;
	readDirs: readonly string[];
	agentsFile?: string;
	shell?: string;
}

/** What to spawn: the argv and the env variables to add to the caller's. */
export interface HeadlessCommand {
	argv: string[];
	env: Record<string, string>;
}

/** Tokens and cost of an agent run, as its CLI reported them (sub agents included). */
export interface AgentUsage {
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	costUsd: number;
	durationMs: number;
}

/** `AgentUsage` with the models the CLI named. */
export interface HeadlessUsage extends AgentUsage {
	models: string[];
}

/** The final text of a headless run and its usage, or the error the CLI reported. */
export interface HeadlessAnswer {
	text: string;
	usage: HeadlessUsage;
	error?: string;
}

const KHAZAD_ONLY = "khazad *";

interface OpencodeRule {
	action: string;
	resource: string;
	effect: "allow" | "deny";
}

function opencodePermissions(readDirs: readonly string[]): OpencodeRule[] {
	return [
		{ action: "*", resource: "*", effect: "deny" },
		{ action: "read", resource: "*", effect: "allow" },
		{ action: "read", resource: "*.env", effect: "deny" },
		{ action: "read", resource: "*.env.*", effect: "deny" },
		{ action: "glob", resource: "*", effect: "allow" },
		{ action: "grep", resource: "*", effect: "allow" },
		...readDirs.map((dir): OpencodeRule => ({ action: "external_directory", resource: `${dir}/*`, effect: "allow" })),
		{ action: "shell", resource: KHAZAD_ONLY, effect: "allow" },
	];
}

const AGENT_FILES: Record<HeadlessCli, { dir: string[]; userDir: string[] }> = {
	claude: { dir: [".claude", "agents"], userDir: [".claude", "agents"] },
	opencode: { dir: [".opencode", "agents"], userDir: [".config", "opencode", "agents"] },
};

const SESSION_MARKERS: { harness: Harness; names: string[] }[] = [
	{ harness: "claude", names: ["CLAUDE_CODE_CHILD_SESSION"] },
	{ harness: "codex", names: ["CODEX_SANDBOX_NETWORK_DISABLED", "CODEX_SANDBOX", "CODEX_THREAD_ID"] },
	{ harness: "opencode", names: ["OPENCODE"] },
];

const EMPTY_USAGE: HeadlessUsage = {
	models: [],
	inputTokens: 0,
	outputTokens: 0,
	cacheReadTokens: 0,
	cacheWriteTokens: 0,
	costUsd: 0,
	durationMs: 0,
};

/**
 * The argv and env of one headless call. Contract, the safety of the call: the only shell command the agent
 * may run is `khazad`, it gets no tool that writes or edits a file, no web tool, no MCP server, and Claude
 * Code loads none of the user's or project's settings (their allow rules would widen the shell); the agent
 * definitions come from `agentsFile` (`claudeAgentDefinitions`). OpenCode runs `--standalone` so its private
 * server reads `OPENCODE_CONFIG_CONTENT`: everything denied, then what the agent needs. The last rule that
 * matches wins and the rules of an agent come after the global ones, so the list is given at both levels:
 * the user's or project's own rules for that agent cannot widen it.
 */
export function headlessCommand(call: HeadlessCall): HeadlessCommand {
	return call.cli === "claude" ? claudeCommand(call) : opencodeCommand(call);
}

function claudeCommand(call: HeadlessCall): HeadlessCommand {
	return {
		argv: [
			"claude",
			"-p",
			call.prompt,
			...(call.agentsFile ? ["--agents", call.agentsFile] : []),
			"--agent",
			call.agent,
			...(call.model ? ["--model", call.model] : []),
			"--setting-sources",
			"",
			"--tools",
			"Bash,Read,Glob,Grep",
			"--allowedTools",
			`Bash(${KHAZAD_ONLY})`,
			"--permission-mode",
			"dontAsk",
			...call.readDirs.flatMap((dir) => ["--add-dir", dir]),
			...CLAUDE_HEADLESS_FLAGS,
		],
		env: {},
	};
}

function opencodeCommand(call: HeadlessCall): HeadlessCommand {
	const permissions = opencodePermissions(call.readDirs);
	const config = { shell: call.shell, permissions, agents: { [call.agent]: { permissions } } };

	return {
		argv: [
			"opencode",
			"run",
			"--standalone",
			"--agent",
			call.agent,
			...(call.model ? ["-m", call.model] : []),
			"--format",
			"json",
			call.prompt,
		],
		env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
	};
}

/**
 * Reads what a headless run printed. Claude Code prints one JSON object (`result`, `is_error`, `modelUsage`,
 * `total_cost_usd`), OpenCode one JSON event per line (`text` parts, `step_finish` with `cost` and `tokens`,
 * `error`). Contract: never throws; a failure the CLI reported, or output that is not its format, is `error`.
 */
export function parseHeadlessOutput(cli: HeadlessCli, stdout: string): HeadlessAnswer {
	return cli === "claude" ? parseClaude(stdout) : parseOpencode(stdout);
}

function parseClaude(stdout: string): HeadlessAnswer {
	const output = parseJson(stdout.trim());

	if (!isObject(output) || typeof output.result !== "string")
		return { text: "", usage: EMPTY_USAGE, error: `no claude JSON result: ${excerpt(stdout)}` };

	const usage = claudeUsage(output) ?? EMPTY_USAGE;

	if (output.is_error === true)
		return { text: output.result, usage, error: output.result || "claude reported an error" };

	return { text: output.result, usage };
}

/** Tokens per model and cost of a `claude -p --output-format json` result; `undefined` without `modelUsage`. */
export function claudeUsage(output: unknown): HeadlessUsage | undefined {
	if (!isObject(output) || !isObject(output.modelUsage)) return undefined;

	const models = Object.entries(output.modelUsage).flatMap(([name, usage]) =>
		isObject(usage) ? [{ name, usage }] : [],
	);
	const sum = (field: string) => models.reduce((total, { usage }) => total + numberOr0(usage[field]), 0);

	return {
		models: models.map(({ name }) => name),
		inputTokens: sum("inputTokens"),
		outputTokens: sum("outputTokens"),
		cacheReadTokens: sum("cacheReadInputTokens"),
		cacheWriteTokens: sum("cacheCreationInputTokens"),
		costUsd: numberOr0(output.total_cost_usd),
		durationMs: numberOr0(output.duration_ms),
	};
}

function parseOpencode(stdout: string): HeadlessAnswer {
	const events = stdout.split("\n").flatMap((line) => {
		const event = parseJson(line.trim());

		return isObject(event) ? [event] : [];
	});
	const failure = events.find((event) => event.type === "error");
	const texts = events.flatMap((event) => textOf(event));
	const usage = events.filter((event) => event.type === "step_finish").reduce(addStep, EMPTY_USAGE);

	if (failure) return { text: texts.join("\n"), usage, error: `opencode error: ${JSON.stringify(failure.error)}` };

	if (events.length === 0) return { text: "", usage, error: `no opencode JSON event: ${excerpt(stdout)}` };

	return { text: texts.join("\n"), usage };
}

function textOf(event: JsonObject): string[] {
	if (event.type !== "text" || !isObject(event.part) || typeof event.part.text !== "string") return [];

	return [event.part.text];
}

function addStep(usage: HeadlessUsage, event: JsonObject): HeadlessUsage {
	const part = isObject(event.part) ? event.part : {};
	const tokens = isObject(part.tokens) ? part.tokens : {};
	const cache = isObject(tokens.cache) ? tokens.cache : {};

	return {
		...usage,
		inputTokens: usage.inputTokens + numberOr0(tokens.input),
		outputTokens: usage.outputTokens + numberOr0(tokens.output) + numberOr0(tokens.reasoning),
		cacheReadTokens: usage.cacheReadTokens + numberOr0(cache.read),
		cacheWriteTokens: usage.cacheWriteTokens + numberOr0(cache.write),
		costUsd: usage.costUsd + numberOr0(part.cost),
	};
}

/**
 * The harness whose shell runs this process, from the variables each one sets in the commands it spawns:
 * `CLAUDE_CODE_CHILD_SESSION` (Claude Code, https://code.claude.com/docs/en/env-vars), `OPENCODE`, the
 * `CODEX_*` sandbox and thread variables, and `KHAZAD_AGENT_ENV` of an agent khazad spawned itself.
 * `undefined` in a plain terminal. Contract: a session found means khazad must not spawn a nested agent.
 */
export function harnessSession(env: Record<string, string | undefined>): Harness | undefined {
	const spawned = HEADLESS_CLIS.find((cli) => env[KHAZAD_AGENT_ENV] === cli);

	if (spawned) return spawned;

	return SESSION_MARKERS.find(({ names }) => names.some((name) => env[name]))?.harness;
}

/**
 * Path of the installed adapter of `agent` for `cli` (`khazad install --harness <cli>`): the project's
 * (`<cwd>/.claude/agents`, `<cwd>/.opencode/agents`) first, then the user's; `undefined` when neither exists.
 */
export function installedAgentFile(
	cli: HeadlessCli,
	agent: HeadlessAgent,
	where: { cwd: string; home: string },
): string | undefined {
	const { dir, userDir } = AGENT_FILES[cli];
	const candidates = [join(where.cwd, ...dir, `${agent}.md`), join(where.home, ...userDir, `${agent}.md`)];

	return candidates.find((path) => existsSync(path));
}

/**
 * The `claude --agents` JSON of installed Claude Code adapters (`text` is the file): description, prompt
 * (the body after the generated marker), `disallowedTools` and the model, `model` when given over the file's.
 * Passing them inline lets `claude -p` load no settings source while running the installed agents.
 */
export function claudeAgentDefinitions(agents: readonly { name: string; text: string }[], model?: string): string {
	return JSON.stringify(
		Object.fromEntries(agents.map(({ name, text }) => [name, claudeDefinition(text, model)])),
		null,
		"\t",
	);
}

function claudeDefinition(text: string, model: string | undefined): JsonObject {
	const [, header = "", body = text] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text) ?? [];
	const fields = new Map(
		header.split("\n").flatMap((line) => {
			const at = line.indexOf(": ");

			return at > 0 ? [[line.slice(0, at), line.slice(at + 2)] as const] : [];
		}),
	);
	const description = parseJson(fields.get("description") ?? "");
	const disallowed = fields.get("disallowedTools");

	return {
		description: typeof description === "string" ? description : (fields.get("description") ?? ""),
		prompt: body.replace(`${MARKDOWN_MARKER}\n\n`, ""),
		...((model ?? fields.get("model")) ? { model: model ?? fields.get("model") } : {}),
		...(disallowed ? { disallowedTools: disallowed.split(", ") } : {}),
	};
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function numberOr0(value: unknown): number {
	return typeof value === "number" ? value : 0;
}

function excerpt(text: string): string {
	const trimmed = text.trim();

	return trimmed === "" ? "(nothing)" : trimmed.slice(0, 300);
}
