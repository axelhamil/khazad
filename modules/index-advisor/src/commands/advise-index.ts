import { resolve } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import {
	type Command,
	type CommandContext,
	flagOption,
	listOption,
	type OptionValues,
	stringOption,
} from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { pct, truncate } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import { assertMeasurableQuery, type MeasuredQuery } from "@packages/pg/guard";
import type { Ui } from "@packages/tui/ui";
import type { EmittedQuerySource } from "../application/ports/emitted-query-source.port.ts";
import {
	type AdviceDeps,
	type AdviceInput,
	type AdviceResult,
	adviseIndex,
	type RenderOrm,
} from "../services/index-advice.ts";

const DEFAULT_TOP = 3;
const MAX_TOP = 10;
const DEFAULT_MAX_COLUMNS = 3;
const MAX_COLUMNS = 5;

export interface AdviseIndexDeps extends AdviceDeps {
	emittedQueries: Record<RenderOrm, EmittedQuerySource>;
}

export function createAdviseIndexCommand(deps: AdviseIndexDeps): Command<Session> {
	return {
		name: "advise-index",
		usage:
			"advise-index <explain inputs> [--also-params JSON]... [--drizzle|--prisma snippet.ts] [--repo DIR [--schema m.ts]...] [--max-columns 3] [--top 3]",
		summary: "btree index candidates from the plan, screened by hypopg, measured for real, one winner on buffers",
		options: {
			...deps.measurer.options,
			drizzle: { type: "string" },
			prisma: { type: "string" },
			repo: { type: "string" },
			schema: { type: "string", multiple: true },
			"also-params": { type: "string", multiple: true },
			"max-columns": { type: "string" },
			top: { type: "string" },
		},
		help: [
			"  query           same inputs as explain, or --drizzle|--prisma <snippet> --repo DIR (exactly one statement,",
			"                  its params; a Prisma snippet runs in record mode, or rolled back with --run)",
			"  candidates      from the column uses of the VERBOSE plan (=, <, <=, >, >=, joins, ORDER BY, GROUP BY): each",
			"                  column, each pair, then all in heuristic order (tenant column, equality, range, sort, group)",
			"                  and all with the sort before the range (first rows of ORDER BY ... LIMIT read in order),",
			"                  minus those a valid non-partial btree index covers (leading columns, same or all reversed order);",
			"                  a scanned partition counts as its partitioned parent (the index goes on the parent, rollout note)",
			"  screening       with hypopg: the candidates the planner uses, by hypothetical cost; without: generated order,",
			"                  which starts with both widest orders, then pairs, then single columns, when a table has an",
			"                  equality, a range and an ORDER BY under a LIMIT: the default --top measures both orders",
			"  a write         (--write) its child tables too: a foreign key without index that a DELETE or a key UPDATE",
			"                  checks is in no plan and hypopg cannot screen it, so it is always measured, on top of --top",
			"  --also-params J other params to screen and measure each candidate on too (repeatable), such as the rare value",
			"                  of a skewed column next to the hot one of --params: a candidate wins on the params it drops",
			"                  most, unless it is worse on another set (verify's no_regression: buffers, spills, time)",
			`  --top N         candidates measured as real indexes, each in a rolled-back transaction (default ${DEFAULT_TOP})`,
			`  --max-columns N widest candidate (default ${DEFAULT_MAX_COLUMNS})`,
			"  winner          the keep verdict (shared hit + read drop >= 10 % and 4 blocks, as compare) with the largest buffer",
			"                  drop; ties: fewer key columns, then the smaller index; no keep: no winner, exit 0",
			"  --generic       refused (usage error): candidates are measured on the custom plan only",
			"  --repo DIR      render the winner with the repo's drizzle-kit (DDL) and its Drizzle index() line; --schema",
			"                  gives the modules defining the table (default: the schema file of the closest drizzle config);",
			"                  when the repo cannot render it, the winner keeps its SQL and says why (renderError)",
			"  --prisma FILE   render for Prisma instead: the @@index([field, field(sort: Desc)]) line on the model mapped",
			"                  to the table (field names, not @map columns) and the SQL of the repo's prisma migrate diff;",
			"                  --schema then is the schema.prisma when it is not found from prisma.config.ts or prisma/",
		].join("\n"),
		run: async (context) => {
			const input = await adviceInput(context, deps);
			const result = await adviseIndex(deps, await context.connect(), input);

			return {
				text: adviceText(input, result, context.ui),
				json: {
					query: input.query.query.text,
					params: input.query.params,
					...(input.alsoParams.length > 0 ? { alsoParams: input.alsoParams } : {}),
					...result,
				} satisfies CommandResult<"advise-index">,
			};
		},
	};
}

async function adviceInput(context: CommandContext<Session>, deps: AdviseIndexDeps): Promise<AdviceInput> {
	const repo = stringOption(context.values, "repo");
	const schema = listOption(context.values, "schema");
	const source = snippetOption(context.values);

	if (!repo && (source || schema.length > 0))
		throw new UsageError("--drizzle, --prisma and --schema need --repo <package dir>.");

	if (flagOption(context.values, "generic"))
		throw new UsageError(
			"advise-index measures the custom plan only: drop --generic (check the generic plan with explain --generic).",
		);

	const emitted =
		source && repo ? await snippetQuery(context, deps.emittedQueries, { ...source, repo, schema }) : undefined;
	const { query, params } = emitted ?? (await deps.measurer.readQuery(context));

	return {
		query: { context, query, params },
		alsoParams: deps.measurer.readAlsoParams(context),
		maxKeyColumns: boundedInt(context.values, "max-columns", DEFAULT_MAX_COLUMNS, MAX_COLUMNS),
		top: boundedInt(context.values, "top", DEFAULT_TOP, MAX_TOP),
		render: renderTarget(context.cwd, repo, source?.orm ?? "drizzle", schema),
	};
}

function renderTarget(cwd: string, repo: string | undefined, orm: RenderOrm, schema: string[]): AdviceInput["render"] {
	if (!repo) return undefined;

	return { orm, repo: resolve(cwd, repo), schema: schema.map((path) => resolve(cwd, path)) };
}

function snippetOption(values: OptionValues): { orm: RenderOrm; snippet: string } | undefined {
	const drizzle = stringOption(values, "drizzle");
	const prisma = stringOption(values, "prisma");

	if (drizzle && prisma) throw new UsageError("--drizzle and --prisma exclude each other: give one snippet.");

	if (prisma) return { orm: "prisma", snippet: prisma };

	return drizzle ? { orm: "drizzle", snippet: drizzle } : undefined;
}

async function snippetQuery(
	context: CommandContext<Session>,
	sources: Record<RenderOrm, EmittedQuerySource>,
	input: { orm: RenderOrm; snippet: string; repo: string; schema: string[] },
): Promise<{ query: MeasuredQuery; params: unknown[] }> {
	const emitted = await sources[input.orm].capture({
		context,
		snippet: input.snippet,
		repo: input.repo,
		schema: input.orm === "prisma" ? input.schema[0] : undefined,
	});
	const [statement] = emitted;

	if (!statement || emitted.length > 1)
		throw new UsageError(
			`advise-index takes one statement, ${input.snippet} emitted ${emitted.length}: keep one query in the snippet.`,
		);

	return {
		query: assertMeasurableQuery(statement.sql, input.orm, flagOption(context.values, "write")),
		params: statement.params,
	};
}

function boundedInt(values: OptionValues, key: string, fallback: number, max: number): number {
	const value = Number(stringOption(values, key) ?? fallback);

	if (!Number.isInteger(value) || value < 1 || value > max)
		throw new UsageError(`--${key} expects an integer between 1 and ${max}.`);

	return value;
}

function adviceText(input: AdviceInput, result: AdviceResult, ui: Ui): string {
	const screening =
		result.method === "hypopg"
			? "hypopg: candidates the planner uses, by hypothetical cost"
			: "all: hypopg not installed, candidates in generated order";
	const several = input.alsoParams.length > 0;
	const tried = result.tried.flatMap(({ ddl, verdict, scenarios }) =>
		(scenarios ?? [{ params: input.query.params, verdict }]).map((scenario) => [
			ddl,
			...(several ? [JSON.stringify(scenario.params)] : []),
			ui.decision(scenario.verdict.decision),
			ui.change(pct(scenario.verdict.bufferChange)),
			scenario.verdict.rule,
		]),
	);
	const header = ["index", ...(several ? ["params"] : []), "verdict", "buffers", "rule"];
	const parts = [
		[
			ui.field("query", truncate(input.query.query.text, 300)),
			ui.field("params", JSON.stringify(input.query.params)),
			...input.alsoParams.map((params) => ui.field("also params", JSON.stringify(params))),
			ui.field("screening", `${screening}, top ${input.top}`),
		].join("\n"),
		ui.section("Tried", tried.length > 0 ? ui.table(header, tried) : "no candidate to measure"),
		ui.section("Winner", winnerText(result, ui)),
	];

	return parts.join("\n");
}

function winnerText(result: AdviceResult, ui: Ui): string {
	const winner = result.winner;

	if (!winner) return ui.tone(result.reason ?? "", "muted");

	return ui.box(
		[
			ui.tone(winner.ddl, "accent"),
			...(winner.drizzleLine ? [ui.field("drizzle", winner.drizzleLine)] : []),
			...(winner.prismaLine ? [ui.field("prisma", winner.prismaLine)] : []),
			...(winner.renderError ? [ui.field("not rendered for the repo", winner.renderError)] : []),
			...(winner.rollout ? [ui.field("rollout", winner.rollout)] : []),
			ui.verdict(winner.verdict.decision, winsOn(winner.params, winner.verdict.reason)),
			ui.field("rule", winner.verdict.rule),
		].join("\n"),
	);
}

function winsOn(params: unknown[] | undefined, reason: string): string {
	return params ? `on ${JSON.stringify(params)}, no other params get worse: ${reason}` : reason;
}
