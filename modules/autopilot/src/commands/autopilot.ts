import { resolve } from "node:path";
import { type Command, type CommandContext, flagOption, listOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";
import type { AgentHooks } from "../application/ports/agent-hooks.port.ts";
import type { KhazadCommands } from "../application/ports/khazad-commands.port.ts";
import type { ProjectState } from "../application/ports/project-state.port.ts";
import { outcomeOf } from "../domain/autopilot-report.ts";
import { DEFAULT_TOP, MAX_TOP } from "../domain/statement-pick.ts";
import { type AutopilotResult, type MeasureArgs, runAutopilot } from "../services/autopilot.ts";

export interface AutopilotCommandDeps {
	commands: KhazadCommands;
	state: ProjectState;
	agents: AgentHooks;
}

export function createAutopilotCommand(deps: AutopilotCommandDeps): Command<Session> {
	return {
		name: "autopilot",
		usage:
			"autopilot [--top 5 | --resume] [--repo DIR [--schema m.ts]...] [--tenant-column c]... [--runs N] [--state-dir DIR]",
		summary:
			"resumable pipeline: top statements, investigate, advise-index, agent proposal, verify, verifier verdict, report",
		options: {
			top: { type: "string" },
			resume: { type: "boolean" },
			repo: { type: "string" },
			schema: { type: "string", multiple: true },
			"tenant-column": { type: "string", multiple: true },
			runs: { type: "string" },
			"state-dir": { type: "string" },
		},
		help: [
			`  --top N         read statements of pg_stat_statements to work on, by total time (default ${DEFAULT_TOP}, max ${MAX_TOP}),`,
			"                  printed before the run; SELECT or WITH only, catalog queries left out",
			"  stages          statements, then per query investigate (the dossier), advise-index (on the hot params, the",
			"                  other scenarios as --also-params), the agent's analysis.json, verify (its candidate), the",
			"                  sql-verifier's verdict.json, then report.md",
			"  files           <state dir>/autopilot/<run>/: run.json, statements.json, report.md, and per query",
			"                  queries/<statement fingerprint>/ the --json envelope of each stage; khazad never applies a fix",
			"  agent hooks     the engine stops at a missing analysis.json (written by the proposing agent: propose indexes,",
			"                  afterQuery, params, or no_fix) or verdict.json (written by the sql-verifier); --resume goes on",
			"  --resume        continue the latest run: a stage whose file parses is skipped, a failed one runs again",
			"  failures        a failing query gets failure.json (stage, error kind, message) and the others go on",
			"  verdict         the stored verdict is the sql-verifier's (verified-run.json, one runs.jsonl line), never verify's",
			"  report          written once no query waits for an agent: summary, failures, then the khazad report of each",
			"                  dossier and verified run",
			"  --repo, --schema   forwarded to advise-index (Drizzle lines); --tenant-column to verify; --runs to every stage",
		].join("\n"),
		run: async (context) => {
			const result = await runAutopilot(
				{ run: (name, args) => deps.commands.run(context, name, args), agents: deps.agents, state: deps.state },
				{
					stateDir: deps.state.dir(context.cwd, stringOption(context.values, "state-dir")),
					top: topOf(context),
					resume: flagOption(context.values, "resume"),
					now: new Date(),
					measure: measureArgs(context),
					progress: context.progress,
				},
			);

			return { text: autopilotText(result, context.ui), json: result };
		},
	};
}

function topOf(context: CommandContext<Session>): number {
	const raw = stringOption(context.values, "top");

	if (raw !== undefined && flagOption(context.values, "resume"))
		throw new UsageError("--resume keeps the --top of the run it continues: drop --top.");

	const top = Number(raw ?? DEFAULT_TOP);

	if (!Number.isInteger(top) || top < 1 || top > MAX_TOP)
		throw new UsageError(`--top expects an integer from 1 to ${MAX_TOP}.`);

	context.progress.step(`top ${top} statements`);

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
		].join("\n"),
		ui.section("Stages", ui.table(["stage", "ran", "skipped"], stages)),
		ui.section("Queries", rows.length > 0 ? ui.table(["statement", "outcome"], rows) : "no read statement to work on"),
		...(failures.length > 0 ? [ui.section("Failures", failures.join("\n"))] : []),
		...(pending.length > 0 ? [ui.section("Waiting for an agent, then --resume", pending.join("\n"))] : []),
		...(result.report ? [ui.field("report", result.report)] : []),
	].join("\n");
}
