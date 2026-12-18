import type { CommandResult } from "@packages/contract/outputs";
import { type CommandContext, type CommandFinding, flagOption, listOption } from "@packages/kit/command";
import { describeError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import { type CapturedQuery, groupQueries, type QueryGroup } from "@packages/kit/query-groups";
import type { Session } from "@packages/pg/connection";
import { assertMeasurableQuery, type MeasuredQuery } from "@packages/pg/guard";
import type { Ui } from "@packages/tui/ui";
import { runComparison } from "./commands/compare.ts";
import { explainQuery } from "./commands/explain.ts";
import type { SourceLocation } from "./domain/plan-analysis.ts";

/** How one distinct statement of a snippet was measured: explained, compared with --index, or skipped. */
type MeasuredStatement = Extract<CommandResult<"drizzle">, { measurements: unknown }>["measurements"][number];

/** A distinct statement as reported: normalized SQL, call count, first params and call site. */
export interface StatementGroup {
	sql: string;
	count: number;
	params: unknown[];
	location?: SourceLocation;
}

/** Statements an ORM snippet sent, grouped and measured, as the ORM command prints and returns them. */
export interface CapturedMeasurement {
	text: string;
	captured: number;
	groups: StatementGroup[];
	measurements: MeasuredStatement[];
	findings: CommandFinding[];
}

/**
 * Groups what an ORM snippet sent (repeats are the N+1 signature) and measures each distinct statement
 * with its first params: explain, or compare with the --index candidates (and --after-setup). `orm`
 * names the origin in refusals; `listed` adds the captured table (run modes). A statement the guard
 * refuses is skipped with its reason, never measured.
 */
export async function measureCaptured(
	context: CommandContext<Session>,
	input: { orm: string; queries: CapturedQuery[]; listed: boolean },
): Promise<CapturedMeasurement> {
	const groups = groupQueries(input.queries);
	const reports: string[] = [];
	const measurements: MeasuredStatement[] = [];
	const findings: CommandFinding[] = [];

	if (input.listed)
		reports.push(context.ui.section("Captured queries", capturedText(input.queries.length, groups, context.ui)));

	for (const group of groups) {
		const report = await measureGroup(context, input.orm, group);

		reports.push(report.text);
		measurements.push(report.json);
		findings.push(...(report.findings ?? []));
	}

	return {
		text: reports.join("\n"),
		captured: input.queries.length,
		groups: groups.map(groupJson),
		measurements,
		findings,
	};
}

/**
 * Compares two statements a snippet returned as `{ before, after }`, with the --index and --after-setup
 * candidates applied to the after side. Contract: throws a UsageError when the guard refuses either.
 */
export async function compareCaptured(
	context: CommandContext<Session>,
	input: { orm: string; before: CapturedQuery; after: CapturedQuery },
) {
	const write = flagOption(context.values, "write");
	const { before, after } = input;
	const beforeQuery = assertMeasurableQuery(before.sql, `${input.orm} before`, write);
	const afterQuery = assertMeasurableQuery(after.sql, `${input.orm} after`, write);
	const { ui } = context;
	const emitted = [
		ui.field("before SQL", before.sql),
		ui.field("before params", JSON.stringify(before.params)),
		ui.field("after SQL", after.sql),
		ui.field("after params", JSON.stringify(after.params)),
	].join("\n");
	const result = await runComparison(context, beforeQuery, before.params, {
		query: afterQuery,
		params: after.params,
		indexes: listOption(context.values, "index"),
		setupPaths: listOption(context.values, "after-setup"),
	});

	return { ...result, text: `${ui.section("Statements", emitted)}\n${result.text}` };
}

/** The distinct statements a snippet sent with their first params and count, unmeasured (--sql-only). */
export function listCaptured(queries: CapturedQuery[], ui: Ui): { text: string; groups: StatementGroup[] } {
	const groups = groupQueries(queries);
	const statements = groups.map(
		(group, index) =>
			`${index + 1}. (${group.count}x) ${group.first.sql}\n   params: ${JSON.stringify(group.first.params)}`,
	);

	return { text: ui.section("Emitted SQL", statements.join("\n")), groups: groups.map(groupJson) };
}

function groupJson(group: QueryGroup): StatementGroup {
	return { sql: group.sql, count: group.count, params: group.first.params, location: group.first.location };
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

function siteText(location: SourceLocation | undefined): string {
	return location ? `${location.file}:${location.line}` : "unknown";
}

async function measureGroup(
	context: CommandContext<Session>,
	orm: string,
	group: QueryGroup,
): Promise<{ text: string; json: MeasuredStatement; findings?: readonly CommandFinding[] }> {
	const { ui } = context;
	const location = group.first.location;
	const site = location ? `\n${ui.field("call site", siteText(location))}` : "";
	const emitted = `${ui.field("emitted SQL", group.first.sql)}\n${ui.field("params", JSON.stringify(group.first.params))}${site}`;
	let query: MeasuredQuery;

	try {
		query = assertMeasurableQuery(group.first.sql, orm, flagOption(context.values, "write"));
	} catch (error) {
		const reason = describeError(error);

		return {
			text: ui.section("Skipped", `${emitted}\n${reason}`),
			json: { sql: group.first.sql, skipped: reason } satisfies MeasuredStatement,
		};
	}

	const indexes = listOption(context.values, "index");

	if (indexes.length > 0) {
		const result = await runComparison(
			context,
			query,
			group.first.params,
			{ query, indexes, setupPaths: listOption(context.values, "after-setup") },
			location,
		);

		return {
			text: `${ui.section("Statement", emitted)}\n${result.text}`,
			json: { sql: group.first.sql, compare: result.json } satisfies MeasuredStatement,
			findings: result.findings,
		};
	}

	const output = await explainQuery(context, query, group.first.params, location);

	return {
		text: `${ui.section("Statement", emitted)}\n${output.text}`,
		json: { sql: group.first.sql, explain: output.json } satisfies MeasuredStatement,
		findings: output.findings,
	};
}
