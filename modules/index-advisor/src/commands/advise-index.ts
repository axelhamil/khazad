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
import { type AdviceDeps, type AdviceInput, type AdviceResult, adviseIndex } from "../services/index-advice.ts";

const DEFAULT_TOP = 3;
const MAX_TOP = 10;
const DEFAULT_MAX_COLUMNS = 3;
const MAX_COLUMNS = 5;

export interface AdviseIndexDeps extends AdviceDeps {
	emittedQueries: EmittedQuerySource;
}

export function createAdviseIndexCommand(deps: AdviseIndexDeps): Command<Session> {
	return {
		name: "advise-index",
		usage:
			"advise-index <explain inputs> [--drizzle snippet.ts] [--repo DIR [--schema m.ts]...] [--max-columns 3] [--top 3]",
		summary: "btree index candidates from the plan, screened by hypopg, measured for real, one winner on buffers",
		options: {
			...deps.measurer.options,
			drizzle: { type: "string" },
			repo: { type: "string" },
			schema: { type: "string", multiple: true },
			"max-columns": { type: "string" },
			top: { type: "string" },
		},
		help: [
			"  query           same inputs as explain, or --drizzle <snippet> --repo DIR (exactly one statement, its params)",
			"  candidates      from the column uses of the VERBOSE plan (=, <, <=, >, >=, joins, ORDER BY, GROUP BY): each",
			"                  column, each pair, then all in heuristic order (tenant column, equality, range, sort, group),",
			"                  minus those a valid non-partial btree index covers (leading columns, same or all reversed order);",
			"                  a scanned partition counts as its partitioned parent (the index goes on the parent, rollout note)",
			"  screening       with hypopg: the candidates the planner uses, by hypothetical cost; without: generated order",
			`  --top N         candidates measured as real indexes, each in a rolled-back transaction (default ${DEFAULT_TOP})`,
			`  --max-columns N widest candidate (default ${DEFAULT_MAX_COLUMNS})`,
			"  winner          the keep verdict (shared hit + read drop >= 10 %, the compare rule) with the largest buffer",
			"                  drop; ties: fewer key columns, then the smaller index; no keep: no winner, exit 0",
			"  --generic       refused (usage error): candidates are measured on the custom plan only",
			"  --repo DIR      render the winner with the repo's drizzle-kit (DDL) and its Drizzle index() line; --schema",
			"                  gives the modules defining the table (default: the schema file of the closest drizzle config);",
			"                  when the repo cannot render it, the winner keeps its SQL and says why (renderError)",
		].join("\n"),
		run: async (context) => {
			const input = await adviceInput(context, deps);
			const result = await adviseIndex(deps, await context.connect(), input);

			return {
				text: adviceText(input, result, context.ui),
				json: {
					query: input.query.query.text,
					params: input.query.params,
					...result,
				} satisfies CommandResult<"advise-index">,
			};
		},
	};
}

async function adviceInput(context: CommandContext<Session>, deps: AdviseIndexDeps): Promise<AdviceInput> {
	const repo = stringOption(context.values, "repo");
	const schema = listOption(context.values, "schema");
	const snippet = stringOption(context.values, "drizzle");

	if (!repo && (snippet || schema.length > 0))
		throw new UsageError("--drizzle and --schema need --repo <package dir>.");

	if (flagOption(context.values, "generic"))
		throw new UsageError(
			"advise-index measures the custom plan only: drop --generic (check the generic plan with explain --generic).",
		);

	const source = snippet && repo ? await snippetQuery(context, deps.emittedQueries, snippet, repo) : undefined;
	const { query, params } = source ?? (await deps.measurer.readQuery(context));

	return {
		query: { context, query, params },
		maxKeyColumns: boundedInt(context.values, "max-columns", DEFAULT_MAX_COLUMNS, MAX_COLUMNS),
		top: boundedInt(context.values, "top", DEFAULT_TOP, MAX_TOP),
		drizzle: repo
			? { repo: resolve(context.cwd, repo), schema: schema.map((path) => resolve(context.cwd, path)) }
			: undefined,
	};
}

async function snippetQuery(
	context: CommandContext<Session>,
	emittedQueries: EmittedQuerySource,
	snippet: string,
	repo: string,
): Promise<{ query: MeasuredQuery; params: unknown[] }> {
	const emitted = await emittedQueries.capture({ context, snippet, repo });
	const [statement] = emitted;

	if (!statement || emitted.length > 1)
		throw new UsageError(
			`advise-index takes one statement, ${snippet} emitted ${emitted.length}: keep one query in the snippet.`,
		);

	return {
		query: assertMeasurableQuery(statement.sql, "drizzle", flagOption(context.values, "write")),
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
	const tried = result.tried.map(({ ddl, verdict }) => [
		ddl,
		ui.decision(verdict.decision),
		ui.change(pct(verdict.bufferChange)),
		verdict.rule,
	]);
	const parts = [
		[
			ui.field("query", truncate(input.query.query.text, 300)),
			ui.field("params", JSON.stringify(input.query.params)),
			ui.field("screening", `${screening}, top ${input.top}`),
		].join("\n"),
		ui.section(
			"Tried",
			tried.length > 0 ? ui.table(["index", "verdict", "buffers", "rule"], tried) : "no candidate to measure",
		),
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
			...(winner.renderError ? [ui.field("drizzle", `not rendered (${winner.renderError})`)] : []),
			...(winner.rollout ? [ui.field("rollout", winner.rollout)] : []),
			ui.verdict(winner.verdict.decision, winner.verdict.reason),
			ui.field("rule", winner.verdict.rule),
		].join("\n"),
	);
}
