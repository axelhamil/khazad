import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { AUTOPILOT_FILES } from "@packages/contract/autopilot";
import { type Command, type CommandContext, flagOption, listOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";
import type { AgentCli } from "../application/ports/agent-cli.port.ts";
import type { AgentHooks } from "../application/ports/agent-hooks.port.ts";
import type { KhazadCommands } from "../application/ports/khazad-commands.port.ts";
import type { ProjectState } from "../application/ports/project-state.port.ts";
import { outcomeOf } from "../domain/autopilot-report.ts";
import { DEFAULT_TOP, MAX_TOP } from "../domain/statement-pick.ts";
import { agentProcess, type Environment } from "../infrastructure/agent-process.ts";
import { AGENT_OPTIONS, type AgentChoice, chooseAgent } from "../services/agent-choice.ts";
import { type AutopilotResult, type MeasureArgs, runAutopilot } from "../services/autopilot.ts";

export interface AgentHost {
	env: Environment;
	khazad: readonly string[];
	notice: (text: string) => void;
}

export interface AutopilotCommandDeps {
	commands: KhazadCommands;
	state: ProjectState;
	agents: AgentHooks;
	host: AgentHost;
}

export function createAutopilotCommand(deps: AutopilotCommandDeps): Command<Session> {
	return {
		name: "autopilot",
		usage: `autopilot [--top 5 [--reads-only] | --resume] [--agent ${AGENT_OPTIONS.join("|")}] [--model M] [--repo DIR [--schema m.ts]...] [--tenant-column c]... [--runs N] [--state-dir DIR]`,
		summary:
			"resumable pipeline: top statements, investigate, advise-index, agent proposal, verify, verifier verdict, report",
		options: {
			top: { type: "string" },
			"reads-only": { type: "boolean" },
			resume: { type: "boolean" },
			agent: { type: "string" },
			model: { type: "string" },
			repo: { type: "string" },
			schema: { type: "string", multiple: true },
			"tenant-column": { type: "string", multiple: true },
			runs: { type: "string" },
			"state-dir": { type: "string" },
		},
		help: [
			`  --top N         statements of pg_stat_statements to work on, by total time (default ${DEFAULT_TOP}, max ${MAX_TOP}),`,
			"                  printed before the run: reads, INSERT, UPDATE, DELETE, MERGE and row locks; utility",
			"                  statements and catalog queries are left out",
			"  a write         runs for real on the database named on stderr before the first one, then is rolled back;",
			"                  --write is passed to every stage; what survives a rollback: see Safety in khazad --help",
			"  --reads-only    leave the statements that write or lock rows out of the top (kept by --resume)",
			"  stages          statements, then per query investigate (the dossier), advise-index (on the hot params, the",
			"                  other scenarios as --also-params), the agent's analysis.json, verify (its candidate), the",
			"                  sql-verifier's verdict.json, then report.md",
			"  files           <state dir>/autopilot/<run>/: run.json, statements.json, report.md, and per query",
			"                  queries/<statement fingerprint>/ the --json envelope of each stage; khazad never applies a fix",
			"  agent hooks     analysis.json (the proposing agent: propose indexes, afterQuery, params, or no_fix) and",
			"                  verdict.json (the sql-verifier); a missing one is asked to the agent CLI of --agent, which",
			"                  khazad spawns headless with the installed agent, khazad as its only shell command and no file",
			"                  writing tool; khazad validates the JSON answer and writes the file itself",
			"  --agent A       auto (default: claude, else opencode, on PATH; none inside a Claude Code, Codex or OpenCode",
			"                  session, whose /khazad-autopilot drives the agents), claude, opencode, or none: stop at the",
			"                  missing file, then --resume once written; codex is refused (codex exec selects no agent and",
			"                  its sandbox refuses the database socket); agents missing: run khazad install --harness <cli>",
			"  --model M       passed to the agent CLI (claude: sonnet, opus or a model id; opencode: provider/model)",
			"  agent's khazad  a shim in <state dir>/agent/ first on its PATH, on the database of this run only, whatever set it;",
			"                  it accepts probe, stats, rules, explain, investigate, advise-index, compare and verify, --write only",
			"                  for a statement that writes, and refuses (exit 2) setups, ORM snippets and options that write a file",
			"  agent failures  a call that fails or answers off the contract, or a proposal verify cannot run, is the query's",
			"                  failure and --resume asks again (the proposal and its error stay in refused-analysis.json);",
			"                  tokens and cost the CLI reported go to agent-calls.jsonl and the report",
			"  --resume        continue the latest run: a stage whose file parses is skipped, a failed one runs again",
			"  failures        a failing query gets failure.json (stage, error kind, message) and the others go on",
			"  verdict         the stored verdict is the sql-verifier's (verified-run.json, one runs.jsonl line), never verify's",
			"  report          written once no query waits for an agent: summary, failures, then the khazad report of each",
			"                  dossier and verified run",
			"  --repo, --schema   forwarded to advise-index (Drizzle lines); --tenant-column to verify; --runs to every stage",
		].join("\n"),
		run: async (context) => {
			const stateDir = deps.state.dir(context.cwd, stringOption(context.values, "state-dir"));
			const top = topOf(context);

			context.progress.step(`top ${top} statements`);

			const choice = chooseAgent(stringOption(context.values, "agent"), {
				env: deps.host.env,
				home: deps.host.env.HOME ?? homedir(),
				cwd: context.cwd,
			});
			const result = await runAutopilot(
				{
					run: (name, args) => deps.commands.run(context, name, args),
					agents: deps.agents,
					cli: agentCli(choice, deps.host, context, stateDir),
					state: deps.state,
					announceWrites: async (count) => deps.host.notice(writesNotice(count, (await context.connect()).origin.url)),
				},
				{
					stateDir,
					top,
					readsOnly: flagOption(context.values, "reads-only"),
					resume: flagOption(context.values, "resume"),
					now: new Date(),
					measure: measureArgs(context),
					progress: context.progress,
					...(choice.cli ? {} : { noAgentReason: choice.reason }),
				},
			);

			return { text: autopilotText(result, context.ui), json: result };
		},
	};
}

function writesNotice(count: number, url: string): string {
	return `khazad autopilot: ${count} of the statements write or lock rows. They run for real on ${url} and every run is rolled back (--reads-only leaves them out).`;
}

function agentCli(
	choice: AgentChoice,
	host: AgentHost,
	{ values, cwd, databaseUrl }: CommandContext<Session>,
	stateDir: string,
): AgentCli | undefined {
	if (!choice.cli) return undefined;

	const model = stringOption(values, "model");

	return agentProcess({
		cli: choice.cli,
		agentFiles: choice.agentFiles,
		env: host.env,
		cwd,
		agentDir: join(stateDir, AUTOPILOT_FILES.agentDir),
		readDirs: [stateDir],
		khazad: host.khazad,
		url: databaseUrl(),
		...(model ? { model } : {}),
	});
}

function topOf(context: CommandContext<Session>): number {
	const raw = stringOption(context.values, "top");

	if (raw !== undefined && flagOption(context.values, "resume"))
		throw new UsageError("--resume keeps the --top of the run it continues: drop --top.");

	if (flagOption(context.values, "reads-only") && flagOption(context.values, "resume"))
		throw new UsageError("--resume keeps the --reads-only of the run it continues: drop --reads-only.");

	const top = Number(raw ?? DEFAULT_TOP);

	if (!Number.isInteger(top) || top < 1 || top > MAX_TOP)
		throw new UsageError(`--top expects an integer from 1 to ${MAX_TOP}.`);

	return top;
}

function measureArgs({ values, cwd }: CommandContext<Session>): MeasureArgs {
	const repo = stringOption(values, "repo");

	return {
		repo: repo === undefined ? undefined : resolve(cwd, repo),
		schema: listOption(values, "schema").map((path) => resolve(cwd, path)),
		tenantColumns: listOption(values, "tenant-column"),
		runs: stringOption(values, "runs"),
	};
}

function autopilotText(result: AutopilotResult, ui: Ui): string {
	const rows = result.queries.map((query) => [query.statement, outcomeOf(query)]);
	const stages = result.stages.map(({ stage, ran, skipped }) => [stage, String(ran), String(skipped)]);
	const pending = result.pending.map(({ statement, hook, file }) => `${statement} ${hook}: write ${file}`);
	const failures = result.queries.flatMap(({ statement, failure }) =>
		failure ? [`${statement} ${failure.stage} (${failure.code}): ${failure.message}`] : [],
	);

	return [
		[
			ui.field("run", result.dir),
			ui.field("top", String(result.top)),
			ui.field("resumed", String(result.resumed)),
			...(result.agent ? [ui.field("agent", agentLine(result.agent))] : []),
		].join("\n"),
		ui.section("Stages", ui.table(["stage", "ran", "skipped"], stages)),
		ui.section("Queries", rows.length > 0 ? ui.table(["statement", "outcome"], rows) : "no statement to work on"),
		...(failures.length > 0 ? [ui.section("Failures", failures.join("\n"))] : []),
		...(pending.length > 0 ? [ui.section("Waiting for an agent", waitingText(result, pending))] : []),
		...(result.report ? [ui.field("report", result.report)] : []),
	].join("\n");
}

function agentLine(agent: NonNullable<AutopilotResult["agent"]>): string {
	if (!agent.cli) return `none (${agent.reason ?? "no agent CLI"})`;

	const model = agent.model ? ` ${agent.model}` : "";

	return `${agent.cli}${model}, ${agent.calls} calls, $${agent.costUsd.toFixed(2)}`;
}

function waitingText(result: AutopilotResult, pending: readonly string[]): string {
	const why = result.agent?.reason ? [`No agent CLI was spawned: ${result.agent.reason}. Ways on:`] : ["Ways on:"];

	return [
		...why,
		"- install claude or opencode, run khazad install --harness claude (or opencode), then khazad autopilot --resume;",
		"- or run /khazad-autopilot inside your agent harness;",
		"- or write each file below, then khazad autopilot --resume.",
		...pending,
	].join("\n");
}
