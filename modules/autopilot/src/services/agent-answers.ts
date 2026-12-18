import { join } from "node:path";
import type { HeadlessAgent } from "@packages/agents/headless";
import { type Analysis, AUTOPILOT_FILES, parseAnalysis, parseVerdict } from "@packages/contract/autopilot";
import type { StateParse } from "@packages/contract/state";
import type { VerifierVerdict } from "@packages/contract/verifier";
import { UsageError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import type { Progress } from "@packages/tui/progress";
import type { AgentCli, AgentReply } from "../application/ports/agent-cli.port.ts";
import type { AgentHooks } from "../application/ports/agent-hooks.port.ts";
import { analysisPrompt, answerJson, verdictPrompt } from "../domain/agent-request.ts";
import { appendAgentCall, type RunDir, writeJson } from "../infrastructure/run-files.ts";

/** Where the answers of a hook come from: the file an agent wrote, else the agent CLI the engine spawns. */
export interface HookContext {
	files: AgentHooks;
	cli?: AgentCli;
	progress: Progress;
	run: RunDir;
	answered(hook: "analysis" | "verdict"): void;
}

/** The query a hook is about: its fingerprint, its text and its stage directory. */
export interface HookQuery {
	statement: string;
	query: string;
	dir: string;
}

interface HookRequest<T> {
	hook: "analysis" | "verdict";
	agent: HeadlessAgent;
	prompt: string;
	parse(text: string): StateParse<T>;
}

const ANSWER_CHARS = 300;

/** The proposal for a query: `analysis.json` when written, else the `sql-optimizer` answer, else `undefined`. */
export async function analysisOf(context: HookContext, query: HookQuery): Promise<Analysis | undefined> {
	const written = context.files.analysis(query);

	if (written || !context.cli) return written;

	return ask(context, context.cli, query, {
		hook: "analysis",
		agent: "sql-optimizer",
		prompt: analysisPrompt({
			statement: query.statement,
			query: query.query,
			dossier: join(query.dir, AUTOPILOT_FILES.investigate),
			advice: join(query.dir, AUTOPILOT_FILES.adviseIndex),
		}),
		parse: parseAnalysis,
	});
}

/** The verifier's verdict: `verdict.json` when written, else the `sql-verifier` answer, else `undefined`. */
export async function verdictOf(context: HookContext, query: HookQuery): Promise<VerifierVerdict | undefined> {
	const written = context.files.verdict(query);

	if (written || !context.cli) return written;

	return ask(context, context.cli, query, {
		hook: "verdict",
		agent: "sql-verifier",
		prompt: verdictPrompt({
			statement: query.statement,
			query: query.query,
			proposal: join(query.dir, AUTOPILOT_FILES.analysis),
			verify: join(query.dir, AUTOPILOT_FILES.verify),
		}),
		parse: parseVerdict,
	});
}

async function ask<T>(context: HookContext, cli: AgentCli, query: HookQuery, request: HookRequest<T>): Promise<T> {
	const started = Date.now();
	const reply = await cli.ask({
		agent: request.agent,
		prompt: request.prompt,
		onTick: (seconds) => context.progress.step(`${request.hook}: ${cli.name} ${request.agent}, ${seconds}s`),
	});
	const parsed = request.parse(answerJson(reply.text));

	record(context, cli, query, request, { reply, ok: parsed.ok, durationMs: Date.now() - started });

	if (!parsed.ok)
		throw new UsageError(
			`${cli.name} ${request.agent} answered off the contract (${parsed.reason}): khazad autopilot --resume asks again. Its answer: ${truncate(reply.text, ANSWER_CHARS)}`,
		);

	writeJson(join(query.dir, AUTOPILOT_FILES[request.hook]), parsed.value);
	context.answered(request.hook);

	return parsed.value;
}

function record<T>(
	context: HookContext,
	cli: AgentCli,
	query: HookQuery,
	request: HookRequest<T>,
	call: { reply: AgentReply; ok: boolean; durationMs: number },
): void {
	const { usage } = call.reply;

	appendAgentCall(context.run, {
		statement: query.statement,
		hook: request.hook,
		cli: cli.name,
		agent: request.agent,
		...(cli.model ? { model: cli.model } : {}),
		ok: call.ok,
		durationMs: call.durationMs,
		inputTokens: usage.inputTokens,
		outputTokens: usage.outputTokens,
		cacheReadTokens: usage.cacheReadTokens,
		cacheWriteTokens: usage.cacheWriteTokens,
		costUsd: usage.costUsd,
	});
}
