import type { CommandResult } from "@packages/contract/outputs";
import {
	type Command,
	type CommandContext,
	type CommandFinding,
	flagOption,
	listOption,
	stringOption,
} from "@packages/kit/command";
import { describeError, UsageError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import { assertMeasurableQuery, type MeasuredQuery } from "@packages/pg/guard";
import type { Ui } from "@packages/tui/ui";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import type { CallSite } from "../domain/call-site.ts";
import { type Captured, captureDrizzle, groupQueries, type QueryGroup } from "../services/drizzle-capture.ts";
import type { CapturedQuery, RepoDrizzle } from "../services/drizzle-runtime.ts";

type MeasuredStatement = Extract<CommandResult<"drizzle">, { measurements: unknown }>["measurements"][number];

/** The drizzle command, measuring the emitted SQL through the given QueryMeasurer. */
export function createDrizzleCommand(measurer: QueryMeasurer): Command<Session> {
	return {
		name: "drizzle",
		usage:
			"drizzle <snippet.ts> --repo <package dir> [--schema mod.ts]... [--run] [--driver D] [--index DDL]... <explain options>",
		summary: "get the SQL Drizzle really emits (toSQL or a logger), then explain or compare it",
		options: {
			...measurer.options,
			repo: { type: "string" },
			schema: { type: "string", multiple: true },
			run: { type: "boolean" },
			driver: { type: "string" },
			index: { type: "string", multiple: true },
			"after-setup": { type: "string", multiple: true },
			"check-results": { type: "boolean" },
			"sql-only": { type: "boolean" },
		},
		help: [
			"  snippet: export default async ({ db, orm, pgCore, schema }) => ...; import repo files by absolute path,",
			"           use orm (the repo's own drizzle-orm: eq, and, sql, inArray...) instead of bare imports",
			"  --repo DIR      package that depends on drizzle-orm (its drizzle-orm, pg-core and driver are used)",
			"  --schema FILE   repeatable: schema module(s) passed to drizzle for db.query.* relational queries",
			"  build mode      (default) db = drizzle.mock: return a builder, an array of them, or { before, after } to compare;",
			"                  return them in an array or object (a bare builder returned by an async function gets awaited)",
			"  --run           db = real connection, every query captured by a logger, all rolled back; groups repeats (N+1),",
			"                  then explains each distinct statement with its first params; each gets its call site (file:line",
			"                  where the db chain starts, relative to the working directory), stamped on its findings",
			"  --driver D      force node-postgres, postgres-js or bun-sql (default: from the package.json)",
			"  --index DDL     compare the query with this candidate index instead of a plain explain",
			"  --sql-only      print the emitted SQL and params, no measurement (build mode needs no database)",
		].join("\n"),
		run: async (context) => {
			const snippetPath = context.positionals[0];
			const repoDir = stringOption(context.values, "repo");

			if (!snippetPath || !repoDir) throw new UsageError("usage: khazad drizzle <snippet.ts> --repo <package dir>");

			const { repo, captured } = await captureDrizzle(measurer, context, snippetPath, repoDir);

			if (flagOption(context.values, "sql-only")) return emittedOnly(repo, captured, context.ui);

			return measureCaptured(measurer, context, repo, captured);
		},
	};
}

async function measureCaptured(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	repo: RepoDrizzle,
	captured: Captured,
) {
	const { ui } = context;
	const header = headerText(repo, captured, ui);

	if (captured.before && captured.after)
		return compareCaptured(measurer, context, header, captured.before, captured.after);

	const groups = groupQueries(captured.queries);
	const reports: string[] = [header];
	const json: MeasuredStatement[] = [];
	const findings: CommandFinding[] = [];

	if (captured.mode === "run")
		reports.push(ui.section("Captured queries", capturedText(captured.queries.length, groups, ui)));

	for (const group of groups) {
		const report = await measureGroup(measurer, context, group);

		reports.push(report.text);
		json.push(report.json);
		findings.push(...(report.findings ?? []));
	}

	return {
		text: reports.join("\n"),
		json: {
			drizzle: {
				version: repo.version,
				driver: repo.driver,
				mode: captured.mode,
			},
			captured: captured.queries.length,
			groups: groups.map(groupJson),
			measurements: json,
		} satisfies CommandResult<"drizzle">,
		findings,
	};
}

function groupJson(group: QueryGroup) {
	return { sql: group.sql, count: group.count, params: group.first.params, location: group.first.location };
}

function headerText(repo: RepoDrizzle, captured: Captured, ui: Ui): string {
	const rcNote = repo.version.startsWith("1.")
		? `\n${ui.tone("warning: drizzle-orm 1.x: .toSQL() may drop casts, prefer --run (logger) for the exact SQL", "warn")}`
		: "";

	return `drizzle-orm ${repo.version} (${repo.driver}), ${captured.mode} mode${rcNote}`;
}

function capturedText(total: number, groups: QueryGroup[], ui: Ui): string {
	const repeated = groups.filter((group) => group.count > 1);
	const warning =
		repeated.length > 0
			? `\n${ui.tone("N+1 suspect", "bad")}: ${repeated.map((group) => `${group.count}x "${truncate(group.sql, 60)}"`).join("; ")}`
			: "";

	return `${total} queries, ${groups.length} distinct${warning}\n${ui.table(
		["#", "count", "call site", "sql"],
		groups.map((group, index) => [
			String(index + 1),
			`${group.count}x`,
			siteText(group.first.location),
			truncate(group.sql, 140),
		]),
	)}`;
}

function siteText(location: CallSite | undefined): string {
	return location ? `${location.file}:${location.line}` : "unknown";
}

async function measureGroup(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	group: QueryGroup,
): Promise<{ text: string; json: MeasuredStatement; findings?: readonly CommandFinding[] }> {
	const { ui } = context;
	const location = group.first.location;
	const site = location ? `\n${ui.field("call site", siteText(location))}` : "";
	const emitted = `${ui.field("emitted SQL", group.first.sql)}\n${ui.field("params", JSON.stringify(group.first.params))}${site}`;
	let query: MeasuredQuery;

	try {
		query = assertMeasurableQuery(group.first.sql, "drizzle", flagOption(context.values, "write"));
	} catch (error) {
		const reason = describeError(error);

		return {
			text: ui.section("Skipped", `${emitted}\n${reason}`),
			json: { sql: group.first.sql, skipped: reason } satisfies MeasuredStatement,
		};
	}

	const indexes = listOption(context.values, "index");

	if (indexes.length > 0) {
		const result = await measurer.compare(
			context,
			query,
			group.first.params,
			{
				query,
				indexes,
				setupPaths: listOption(context.values, "after-setup"),
			},
			location,
		);

		return {
			text: `${ui.section("Statement", emitted)}\n${result.text}`,
			json: { sql: group.first.sql, compare: result.json } satisfies MeasuredStatement,
			findings: result.findings,
		};
	}

	const output = await measurer.explain(context, query, group.first.params, location);

	return {
		text: `${ui.section("Statement", emitted)}\n${output.text}`,
		json: { sql: group.first.sql, explain: output.json } satisfies MeasuredStatement,
		findings: output.findings,
	};
}

async function compareCaptured(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	header: string,
	before: CapturedQuery,
	after: CapturedQuery,
) {
	const write = flagOption(context.values, "write");
	const beforeQuery = assertMeasurableQuery(before.sql, "drizzle before", write);
	const afterQuery = assertMeasurableQuery(after.sql, "drizzle after", write);
	const { ui } = context;
	const emitted = [
		ui.field("before SQL", before.sql),
		ui.field("before params", JSON.stringify(before.params)),
		ui.field("after SQL", after.sql),
		ui.field("after params", JSON.stringify(after.params)),
	].join("\n");
	const result = await measurer.compare(context, beforeQuery, before.params, {
		query: afterQuery,
		params: after.params,
		indexes: listOption(context.values, "index"),
		setupPaths: listOption(context.values, "after-setup"),
	});

	return {
		text: `${header}\n${ui.section("Statements", emitted)}\n${result.text}`,
		json: result.json satisfies CommandResult<"drizzle">,
		findings: result.findings,
	};
}

function emittedOnly(repo: RepoDrizzle, captured: Captured, ui: Ui) {
	const queries = captured.before && captured.after ? [captured.before, captured.after] : captured.queries;
	const groups = groupQueries(queries);
	const statements = groups.map(
		(group, index) =>
			`${index + 1}. (${group.count}x) ${group.first.sql}\n   params: ${JSON.stringify(group.first.params)}`,
	);

	return {
		text: `${headerText(repo, captured, ui)}\n${ui.section("Emitted SQL", statements.join("\n"))}`,
		json: {
			drizzle: { version: repo.version, driver: repo.driver, mode: captured.mode },
			groups: groups.map(groupJson),
		} satisfies CommandResult<"drizzle">,
	};
}
