import { ERROR_KINDS } from "@packages/kit/errors";
import { z } from "zod";
import { parseStored, type StateParse } from "./state.ts";
import { type VerifierVerdict, VerifierVerdictSchema } from "./verifier.ts";

/** Directory of the autopilot runs inside the state directory, one sub directory per run. */
export const AUTOPILOT_DIR = "autopilot";

/**
 * The files of an autopilot run, public contract of the `/khazad-autopilot` command: the run directory
 * holds `manifest`, `statements`, `report` and `agentCalls`, each `queries/<statement fingerprint>/` the others;
 * `agentDir` (`<state dir>/agent/`) holds the `khazad` shim and the agent definitions a spawned agent
 * CLI gets. `analysis` and `verdict` come from the proposing agent and the `sql-verifier`: written by the agent
 * in a harness session, by the engine from the answer of the agent CLI it spawned. `refusedAnalysis` is the last
 * proposal of a spawned agent that verify could not run, with the error, handed to the agent when it is asked again.
 */
export const AUTOPILOT_FILES = {
	manifest: "run.json",
	statements: "statements.json",
	investigate: "investigate.json",
	adviseIndex: "advise-index.json",
	analysis: "analysis.json",
	refusedAnalysis: "refused-analysis.json",
	candidate: "candidate.sql",
	verify: "verify.json",
	verdict: "verdict.json",
	verifiedRun: "verified-run.json",
	failure: "failure.json",
	report: "report.md",
	agentCalls: "agent-calls.jsonl",
	agentDir: "agent",
} as const;

/** The pipeline stages, in order; `analysis` and `verdict` are the agent hooks. */
export const AUTOPILOT_STAGES = [
	"statements",
	"investigate",
	"advise-index",
	"analysis",
	"verify",
	"verdict",
	"report",
] as const;

/** One stage of the autopilot pipeline. */
export type AutopilotStage = (typeof AUTOPILOT_STAGES)[number];

const AnalysisSchema = z
	.discriminatedUnion("decision", [
		z.strictObject({
			decision: z.literal("propose"),
			reason: z.string().min(1),
			indexes: z.array(z.string().min(1)).optional().describe("CREATE INDEX statements, verify --index"),
			afterQuery: z.string().min(1).optional().describe("the rewritten query, verify --after-file"),
			params: z.array(z.unknown()).optional().describe("verify --params; absent: hot, cold, rare, largest tenant"),
		}),
		z.strictObject({ decision: z.literal("no_fix"), reason: z.string().min(1) }),
	])
	.refine((analysis) => analysis.decision === "no_fix" || (analysis.indexes ?? []).length > 0 || analysis.afterQuery, {
		message: "a proposal needs indexes or an afterQuery",
	})
	.meta({ id: "AutopilotAnalysis" });

/**
 * A validated `analysis.json`, written by the proposing agent from the dossier: a candidate for `khazad verify`
 * (`indexes` DDL, a rewritten `afterQuery`, the `params` to verify on, else verify picks hot, cold, rare
 * and largest tenant), or `no_fix` with its reason. Contract: a proposal carries an index or a rewrite.
 */
export type Analysis = z.infer<typeof AnalysisSchema>;

/** `failure.json`: the stage a query failed at, the error kind (the exit code it would have) and the message. */
export const StageFailureSchema = z
	.strictObject({
		stage: z.enum(AUTOPILOT_STAGES),
		code: z.enum(ERROR_KINDS).describe("the error kind, its exit code"),
		message: z.string(),
	})
	.meta({ id: "AutopilotFailure" });

/** A typed stage failure of one query. */
export type StageFailure = z.infer<typeof StageFailureSchema>;

const RunManifestSchema = z.strictObject({
	id: z.string().min(1),
	startedAt: z.iso.datetime(),
	top: z.number().int().positive(),
	readsOnly: z
		.boolean()
		.optional()
		.describe("writes are left out of the top; absent from a run of 0.1.1, which picked reads only"),
});

/** A validated `run.json`: what a resumed run keeps from the first invocation. */
export type RunManifest = z.infer<typeof RunManifestSchema>;

/** Parses `analysis.json`. Contract: never throws; a bad text is `{ ok: false, reason }`. */
export function parseAnalysis(text: string): StateParse<Analysis> {
	return parseStored(text, AnalysisSchema);
}

/** Parses `verdict.json`, the `sql-verifier` answer. Contract: never throws. */
export function parseVerdict(text: string): StateParse<VerifierVerdict> {
	return parseStored(text, VerifierVerdictSchema);
}

/** Parses `run.json`. Contract: never throws. */
export function parseRunManifest(text: string): StateParse<RunManifest> {
	return parseStored(text, RunManifestSchema);
}

const AgentCallSchema = z
	.strictObject({
		statement: z.string(),
		hook: z.enum(["analysis", "verdict"]),
		cli: z.string(),
		agent: z.string(),
		model: z.string().optional(),
		ok: z.boolean().describe("the answer was on the contract"),
		durationMs: z.number(),
		inputTokens: z.number(),
		outputTokens: z.number(),
		cacheReadTokens: z.number(),
		cacheWriteTokens: z.number(),
		costUsd: z.number(),
	})
	.meta({ id: "AutopilotAgentCall" });

/**
 * A validated line of `agent-calls.jsonl`: an agent CLI call the engine made at a hook, its duration and the tokens
 * and cost the CLI reported (zero when it reported none). The report totals them over the whole run.
 */
export type AgentCall = z.infer<typeof AgentCallSchema>;

/** Parses one line of `agent-calls.jsonl`. Contract: never throws. */
export function parseAgentCall(line: string): StateParse<AgentCall> {
	return parseStored(line, AgentCallSchema);
}
