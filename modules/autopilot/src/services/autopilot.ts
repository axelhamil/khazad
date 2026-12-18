import { existsSync } from "node:fs";
import { join } from "node:path";
import { AUTOPILOT_FILES, type AutopilotStage } from "@packages/contract/autopilot";
import { type Envelope, successEnvelope } from "@packages/contract/envelope";
import { type CommandResult, outputSchemas } from "@packages/contract/outputs";
import { storedVerdict } from "@packages/contract/verifier";
import { describeError, errorKind, KhazadError } from "@packages/kit/errors";
import { statementFingerprint } from "@packages/kit/fingerprint";
import type { Progress } from "@packages/tui/progress";
import type { AgentCli } from "../application/ports/agent-cli.port.ts";
import type { AgentHooks } from "../application/ports/agent-hooks.port.ts";
import type { StageCommand } from "../application/ports/khazad-commands.port.ts";
import type { ProjectState } from "../application/ports/project-state.port.ts";
import { type AgentSummary, agentSummary, renderAutopilotReport } from "../domain/autopilot-report.ts";
import { changesOrLocks, pickStatements } from "../domain/statement-pick.ts";
import {
	clearFailure,
	createRun,
	latestRun,
	queryDir,
	type RunDir,
	readAgentCalls,
	readEnvelopeFile,
	writeFailure,
	writeJson,
	writeText,
} from "../infrastructure/run-files.ts";
import { analysisOf, type HookContext, verdictOf } from "./agent-answers.ts";
import { type StageTally, stageTally } from "./stage-tally.ts";

export type AutopilotResult = CommandResult<"autopilot">;

type QueryOutcome = AutopilotResult["queries"][number];

/** Runs a khazad command and returns its `--json` result, bound to the autopilot's session. */
type RunCommand = (name: StageCommand, args: string[]) => Promise<unknown>;

/**
 * What the pipeline calls: other khazad commands, the agent files, the agent CLI it spawns at a hook when
 * a file is missing (none: the engine waits for the file), the `.khazad/` ledger, and `announceWrites`, called
 * once before the first statement that writes is measured (it runs for real, rolled back).
 */
export interface AutopilotPorts {
	run: RunCommand;
	agents: AgentHooks;
	cli?: AgentCli;
	state: Pick<ProjectState, "recordVerdict">;
	announceWrites: (count: number) => Promise<void>;
}

/** One invocation: a new run of the `top` statements, reads only or not, or `resume` of the latest one. */
export interface AutopilotInput {
	stateDir: string;
	top: number;
	readsOnly: boolean;
	resume: boolean;
	now: Date;
	measure: MeasureArgs;
	progress: Progress;
	noAgentReason?: string;
}

/** The options the stages forward to the commands they run. */
export interface MeasureArgs {
	repo?: string;
	schema: string[];
	tenantColumns: string[];
	runs?: string;
}

interface QueryWork {
	statement: string;
	query: string;
	dir: string;
	progress: Progress;
}

interface Pipeline {
	ports: AutopilotPorts;
	input: AutopilotInput;
	run: RunDir;
	tally: StageTally;
}

const STATEMENT_ROWS = "100";

/**
 * The autopilot pipeline: statements, then per query investigate, advise-index, the agent's analysis,
 * verify and the sql-verifier's verdict, then the report once no query waits for an agent.
 * Contract: a stage whose file parses is skipped (resume); a failing query writes its typed failure and
 * never stops the others, and is retried on resume; only the statements stage throws (no query to work on).
 */
export async function runAutopilot(ports: AutopilotPorts, input: AutopilotInput): Promise<AutopilotResult> {
	const run = input.resume ? latestRun(input.stateDir) : createRun(input.stateDir, pickOf(input), input.now);
	const pipeline: Pipeline = { ports, input, run, tally: stageTally() };
	const statements = await statementsStage(pipeline);
	const queries: QueryOutcome[] = [];
	const writes = statements.filter(changesOrLocks).length;

	if (writes > 0) await ports.announceWrites(writes);

	for (const [index, query] of statements.entries()) {
		const label = `query ${index + 1}/${statements.length}`;

		input.progress.step(label, { done: index, total: statements.length });
		queries.push(await advanceQuery(pipeline, workOf(run, query, input.progress.within(label))));
	}

	const pending = pendingHooks(queries);
	const agent = agentOf(pipeline);
	const report = pending.length === 0 ? await reportStage(pipeline, queries, agent) : undefined;

	return {
		run: run.manifest.id,
		dir: run.dir,
		top: run.manifest.top,
		resumed: input.resume,
		stages: pipeline.tally.list(),
		queries,
		pending,
		...(report ? { report } : {}),
		agent,
	};
}

function pickOf({ top, readsOnly }: AutopilotInput): { top: number; readsOnly?: boolean } {
	return readsOnly ? { top, readsOnly } : { top };
}

function workOf(run: RunDir, query: string, progress: Progress): QueryWork {
	const statement = statementFingerprint(query);

	return { statement, query, dir: queryDir(run, statement), progress };
}

function agentOf({ ports, input, run }: Pipeline): AgentSummary {
	const { cli } = ports;
	const who = cli
		? { cli: cli.name, ...(cli.model ? { model: cli.model } : {}) }
		: { cli: null, ...(input.noAgentReason ? { reason: input.noAgentReason } : {}) };

	return agentSummary(who, readAgentCalls(run));
}

function hookContext({ ports, run, tally }: Pipeline, work: QueryWork): HookContext {
	return {
		files: ports.agents,
		cli: ports.cli,
		progress: work.progress,
		run,
		answered: (hook) => {
			if (hook === "analysis") tally.ran("analysis");
		},
	};
}

async function statementsStage(pipeline: Pipeline): Promise<string[]> {
	const { run } = pipeline;
	const envelope = await commandStage(pipeline, "statements", join(run.dir, AUTOPILOT_FILES.statements), [
		"--limit",
		STATEMENT_ROWS,
		"--order",
		"total",
	]);
	const result = outputSchemas.statements.parse(envelope.result);

	if (!result.available) throw new KhazadError(result.message);

	return pickStatements(
		result.rows.map((row) => row.query),
		{ top: run.manifest.top, readsOnly: run.manifest.readsOnly ?? false },
	);
}

async function advanceQuery(pipeline: Pipeline, work: QueryWork): Promise<QueryOutcome> {
	const current: { stage: AutopilotStage } = { stage: "investigate" };

	try {
		const outcome = await queryPipeline(pipeline, work, current);

		clearFailure(work.dir);

		return outcome;
	} catch (error) {
		const failure = { stage: current.stage, code: errorKind(error), message: describeError(error) };

		writeFailure(work.dir, failure);

		return { ...base(work), status: "failed", failure };
	}
}

async function queryPipeline(
	pipeline: Pipeline,
	work: QueryWork,
	current: { stage: AutopilotStage },
): Promise<QueryOutcome> {
	const { input } = pipeline;
	const dossier = await commandStage(
		pipeline,
		"investigate",
		stageFile(work, "investigate"),
		investigateArgs(work, input),
	);

	current.stage = "advise-index";
	await commandStage(pipeline, "advise-index", stageFile(work, "adviseIndex"), adviceArgs(work, input, dossier));

	current.stage = "analysis";

	const analysis = await analysisOf(hookContext(pipeline, work), work);

	if (!analysis) return { ...base(work), status: "awaiting_analysis" };

	if (analysis.decision === "no_fix") return { ...base(work), status: "no_fix", reason: analysis.reason };

	current.stage = "verify";
	await commandStage(pipeline, "verify", stageFile(work, "verify"), verifyArgs(work, input, analysis));

	current.stage = "verdict";

	const verdict = await storeVerdict(pipeline, work);

	return verdict ? { ...base(work), status: "verified", verdict } : { ...base(work), status: "awaiting_verdict" };
}

function base(work: QueryWork): Pick<QueryOutcome, "statement" | "query" | "dir"> {
	return { statement: work.statement, query: work.query, dir: work.dir };
}

function stageFile(work: Pick<QueryWork, "dir">, file: keyof typeof AUTOPILOT_FILES): string {
	return join(work.dir, AUTOPILOT_FILES[file]);
}

async function commandStage(pipeline: Pipeline, name: StageCommand, file: string, args: string[]): Promise<Envelope> {
	const done = readEnvelopeFile(file);

	if (done) {
		pipeline.tally.skipped(name);

		return done;
	}

	const envelope = successEnvelope(name, await pipeline.ports.run(name, args), undefined);

	writeJson(file, envelope);
	pipeline.tally.ran(name);

	return envelope;
}

function investigateArgs(work: QueryWork, input: AutopilotInput): string[] {
	return [...queryArgs(work), ...runsArgs(input.measure)];
}

function adviceArgs(work: QueryWork, input: AutopilotInput, dossier: Envelope): string[] {
	const [params = [], ...others] = scenarioParams(dossier);
	const { repo, schema } = input.measure;

	return [
		...queryArgs(work),
		...(params.length > 0 ? ["--params", JSON.stringify(params)] : []),
		...others.flatMap((other) => ["--also-params", JSON.stringify(other)]),
		...(repo ? ["--repo", repo, ...schema.flatMap((path) => ["--schema", path])] : []),
		...runsArgs(input.measure),
	];
}

function scenarioParams(dossier: Envelope): unknown[][] {
	const [statement] = outputSchemas.investigate.parse(dossier.result).statements;
	const scenarios = statement?.scenarios ?? [];
	const hot = scenarios.find((scenario) => scenario.name === "hot") ?? scenarios[0];

	if (!hot) return [];

	const others = scenarios.filter((scenario) => JSON.stringify(scenario.params) !== JSON.stringify(hot.params));

	return [hot.params, ...others.map((scenario) => scenario.params)];
}

function verifyArgs(
	work: QueryWork,
	input: AutopilotInput,
	analysis: { indexes?: string[]; afterQuery?: string; params?: unknown[] },
): string[] {
	const candidate = analysis.afterQuery ? candidateFile(work, analysis.afterQuery) : undefined;

	return [
		...queryArgs(work),
		...(analysis.params ? ["--params", JSON.stringify(analysis.params)] : []),
		...(analysis.indexes ?? []).flatMap((ddl) => ["--index", ddl]),
		...(candidate ? ["--after-file", candidate] : []),
		...input.measure.tenantColumns.flatMap((column) => ["--tenant-column", column]),
		...runsArgs(input.measure),
	];
}

function queryArgs({ query }: QueryWork): string[] {
	return ["-e", query, ...(changesOrLocks(query) ? ["--write"] : [])];
}

function candidateFile(work: QueryWork, query: string): string {
	const path = stageFile(work, "candidate");

	writeText(path, `${query}\n`);

	return path;
}

function runsArgs(measure: MeasureArgs): string[] {
	return measure.runs ? ["--runs", measure.runs] : [];
}

async function storeVerdict(pipeline: Pipeline, work: QueryWork): Promise<QueryOutcome["verdict"]> {
	const file = stageFile(work, "verifiedRun");
	const stored = readEnvelopeFile(file);

	if (stored) {
		pipeline.tally.skipped("verdict");

		return storedVerdict(outputSchemas.verify.parse(stored.result).verified);
	}

	const verified = await verdictOf(hookContext(pipeline, work), work);

	if (!verified) return undefined;

	const verify = readEnvelopeFile(stageFile(work, "verify"));
	const result = { ...outputSchemas.verify.parse(verify?.result), verified };
	const decision = storedVerdict(verified);

	writeJson(file, successEnvelope("verify", result, undefined));
	pipeline.ports.state.recordVerdict(pipeline.input.stateDir, work.statement, decision);
	pipeline.tally.ran("verdict");

	return decision;
}

function pendingHooks(queries: readonly QueryOutcome[]): AutopilotResult["pending"] {
	return queries.flatMap((query): AutopilotResult["pending"] => {
		if (query.status === "awaiting_analysis")
			return [{ statement: query.statement, hook: "analysis", file: join(query.dir, AUTOPILOT_FILES.analysis) }];

		if (query.status === "awaiting_verdict")
			return [{ statement: query.statement, hook: "verdict", file: join(query.dir, AUTOPILOT_FILES.verdict) }];

		return [];
	});
}

async function reportStage(pipeline: Pipeline, queries: readonly QueryOutcome[], agent: AgentSummary): Promise<string> {
	const { run, tally } = pipeline;
	const file = join(run.dir, AUTOPILOT_FILES.report);

	if (!tally.anyRan() && existsSync(file)) {
		tally.skipped("report");

		return file;
	}

	const documents = await queryDocuments(pipeline, queries);

	writeText(file, renderAutopilotReport({ run: run.manifest.id, top: run.manifest.top, queries, documents, agent }));
	tally.ran("report");

	return file;
}

async function queryDocuments(pipeline: Pipeline, queries: readonly QueryOutcome[]): Promise<string[]> {
	const documents: string[] = [];

	for (const query of queries)
		for (const file of reportedFiles(query)) {
			const rendered = outputSchemas.report.parse(await pipeline.ports.run("report", [file]));

			documents.push(rendered.markdown.trimEnd());
		}

	return documents;
}

function reportedFiles(query: QueryOutcome): string[] {
	const files = [stageFile(query, "investigate"), stageFile(query, "verifiedRun")];

	return files.filter((file) => readEnvelopeFile(file) !== undefined);
}
