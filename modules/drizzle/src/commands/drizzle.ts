import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, flagOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import type { RunSetup } from "@packages/pg/repo-driver";
import type { Ui } from "@packages/tui/ui";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import { type Captured, captureDrizzle } from "../services/drizzle-capture.ts";
import type { RepoDrizzle } from "../services/drizzle-runtime.ts";
import { captureScales, type ScaledCapture, scaleScripts, scalingFindings } from "../services/scaling.ts";

export function createDrizzleCommand(measurer: QueryMeasurer): Command<Session> {
	return {
		name: "drizzle",
		usage:
			"drizzle <snippet.ts> --repo <package dir> [--schema mod.ts]... [--run] [--driver D] [--index DDL]... [--check-results] [--scale-setup SQL]... <explain options>",
		summary: "get the SQL Drizzle really emits (toSQL or a logger), then explain or compare it",
		options: {
			...measurer.options,
			repo: { type: "string" },
			schema: { type: "string", multiple: true },
			run: { type: "boolean" },
			driver: { type: "string" },
			index: { type: "string", multiple: true },
			"after-setup": { type: "string", multiple: true },
			"scale-setup": { type: "string", multiple: true },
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
			"  --scale-setup F repeatable, with --run, at least two, smallest data first (`khazad seed --scale N --out`): runs the snippet once per",
			"                  script (each rolled back, after --setup), no explain, and flags n_plus_one_scaling on every statement",
			"                  whose call count grows with the data, at the call site of its loop; a constant count is a bounded loop",
			"  --index DDL     compare the query with this candidate index instead of a plain explain",
			"  --check-results with { before, after } or --index: also compare the rows, not only the row count",
			"  --sql-only      print the emitted SQL and params, no measurement (build mode needs no database)",
		].join("\n"),
		run: async (context) => {
			const snippetPath = context.positionals[0];
			const repoDir = stringOption(context.values, "repo");

			if (!snippetPath || !repoDir) throw new UsageError("usage: khazad drizzle <snippet.ts> --repo <package dir>");

			const scripts = scaleScripts(measurer, context);

			if (scripts.length > 0) return scalingReport(measurer, context, { snippet: snippetPath, repo: repoDir, scripts });

			const { repo, captured } = await captureDrizzle(measurer, context, snippetPath, repoDir);

			if (flagOption(context.values, "sql-only")) return emittedOnly(measurer, repo, captured, context.ui);

			return measureCaptured(measurer, context, repo, captured);
		},
	};
}

async function scalingReport(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	input: { snippet: string; repo: string; scripts: RunSetup[] },
) {
	if (!flagOption(context.values, "run")) throw new UsageError("--scale-setup needs --run: it counts real queries.");

	const scaled = await captureScales(measurer, context, input);
	const findings = scalingFindings(scaled.statements);

	return {
		text: scalingText(context.ui, scaled, findings),
		json: {
			drizzle: drizzleInfo(scaled.repo, "run"),
			groups: scaled.groups.map((group) => ({
				sql: group.sql,
				count: group.count,
				params: group.first.params,
				location: group.first.location,
			})),
			scales: scaled.scales,
			scaling: scaled.statements,
			findings,
		} satisfies CommandResult<"drizzle">,
		findings,
	};
}

function scalingText(ui: Ui, scaled: ScaledCapture, findings: readonly { node: string }[]): string {
	const rows = scaled.statements.map((statement, index) => [
		String(index + 1),
		statement.counts.map((count) => `${count}x`).join(" -> "),
		statement.location ? `${statement.location.file}:${statement.location.line}` : "unknown",
		truncate(statement.sql, 100),
	]);
	const table = ui.table(["#", "count per scale", "call site", "sql"], rows);
	const verdict =
		findings.length > 0
			? findings.map((finding) => ui.tone(`N+1 scales with the data: ${finding.node}`, "bad")).join("\n")
			: "no statement scales with the data";

	return [
		`drizzle-orm ${scaled.repo.version} (${scaled.repo.driver}), run mode, ${scaled.scales.length} scales`,
		ui.section("Scaling", `${scaled.scales.join(" -> ")}\n${table}\n${verdict}`),
	].join("\n");
}

async function measureCaptured(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	repo: RepoDrizzle,
	captured: Captured,
) {
	const header = headerText(repo, captured, context.ui);

	if (captured.before && captured.after) {
		const result = await measurer.compareCaptured(context, {
			orm: "drizzle",
			before: captured.before,
			after: captured.after,
		});

		return { ...result, text: `${header}\n${result.text}`, json: result.json satisfies CommandResult<"drizzle"> };
	}

	const measured = await measurer.measureCaptured(context, {
		orm: "drizzle",
		queries: captured.queries,
		listed: captured.mode === "run",
	});

	return {
		text: `${header}\n${measured.text}`,
		json: {
			drizzle: drizzleInfo(repo, captured.mode),
			captured: measured.captured,
			groups: measured.groups,
			measurements: measured.measurements,
		} satisfies CommandResult<"drizzle">,
		findings: measured.findings,
	};
}

function drizzleInfo(repo: RepoDrizzle, mode: Captured["mode"]) {
	return { version: repo.version, driver: repo.driver, mode };
}

function headerText(repo: RepoDrizzle, captured: Captured, ui: Ui): string {
	const rcNote = repo.version.startsWith("1.")
		? `\n${ui.tone("warning: drizzle-orm 1.x: .toSQL() may drop casts, prefer --run (logger) for the exact SQL", "warn")}`
		: "";

	return `drizzle-orm ${repo.version} (${repo.driver}), ${captured.mode} mode${rcNote}`;
}

function emittedOnly(measurer: QueryMeasurer, repo: RepoDrizzle, captured: Captured, ui: Ui) {
	const queries = captured.before && captured.after ? [captured.before, captured.after] : captured.queries;
	const listed = measurer.listCaptured(queries, ui);

	return {
		text: `${headerText(repo, captured, ui)}\n${listed.text}`,
		json: { drizzle: drizzleInfo(repo, captured.mode), groups: listed.groups } satisfies CommandResult<"drizzle">,
	};
}
