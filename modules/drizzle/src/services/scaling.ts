import { type CommandContext, listOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { findingFingerprint, statementFingerprint } from "@packages/kit/fingerprint";
import { truncate } from "@packages/kit/format";
import { groupQueries, type QueryGroup } from "@packages/kit/query-groups";
import type { Session } from "@packages/pg/connection";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import { type ScaledStatement, scalesWithData } from "../domain/scaling.ts";
import { captureDrizzle } from "./drizzle-capture.ts";
import type { RepoDrizzle } from "./drizzle-runtime.ts";

const SCALE_OPTION = "scale-setup";

/** One snippet run per `--scale-setup` script: the repo's Drizzle, the scripts' labels and every statement with its count per scale. */
export interface ScaledCapture {
	repo: RepoDrizzle;
	scales: string[];
	statements: ScaledStatement[];
	groups: QueryGroup[];
}

/** The `--scale-setup` scripts of a command, or none. Contract: a UsageError unless there are at least two and `--run` is set. */
export function scaleScripts(measurer: QueryMeasurer, context: CommandContext<Session>) {
	const paths = listOption(context.values, SCALE_OPTION);

	if (paths.length === 0) return [];

	if (paths.length < 2) throw new UsageError("--scale-setup needs at least two scripts, smallest data first.");

	return measurer.scripts(paths, SCALE_OPTION, context);
}

/**
 * Runs the snippet once per scale script (each run rolled back, after the --setup scripts) and merges the statements
 * by fingerprint, `counts` following the scripts order. `groups` are those of the last run.
 */
export async function captureScales(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	input: { snippet: string; repo: string; scripts: ReturnType<typeof scaleScripts> },
): Promise<ScaledCapture> {
	const runs: { repo: RepoDrizzle; groups: QueryGroup[] }[] = [];

	for (const script of input.scripts) {
		const { repo, captured } = await captureDrizzle(measurer, context, input.snippet, input.repo, script);

		if (captured.before || captured.after)
			throw new UsageError("--scale-setup counts queries: { before, after } is for khazad drizzle without it.");

		runs.push({ repo, groups: groupQueries(captured.queries) });
	}

	const last = runs.at(-1);

	if (!last) throw new UsageError("--scale-setup needs at least two scripts, smallest data first.");

	return {
		repo: last.repo,
		scales: input.scripts.map((script) => script.label),
		statements: mergeByFingerprint(runs.map((run) => run.groups)),
		groups: last.groups,
	};
}

function mergeByFingerprint(runs: QueryGroup[][]): ScaledStatement[] {
	const merged = new Map<string, ScaledStatement>();

	runs.forEach((groups, scale) => {
		for (const group of groups) {
			const fingerprint = statementFingerprint(group.sql);
			const known = merged.get(fingerprint) ?? {
				fingerprint,
				sql: group.sql,
				counts: runs.map(() => 0),
				location: group.first.location,
			};

			known.counts[scale] = (known.counts[scale] ?? 0) + group.count;
			known.location = group.first.location ?? known.location;
			merged.set(fingerprint, known);
		}
	});

	return [...merged.values()];
}

/** One `n_plus_one_scaling` finding per statement whose call count grows with the data, at the call site of its loop. */
export function scalingFindings(statements: ScaledStatement[]) {
	return statements.filter(scalesWithData).map((statement) => {
		const node = truncate(statement.sql, 60);

		return {
			rule: "n_plus_one_scaling" as const,
			node,
			path: "",
			costMs: 0,
			buffers: 0,
			numbers: Object.fromEntries(statement.counts.map((count, scale) => [`calls_scale_${scale + 1}`, count])),
			hint: `the statement runs ${statement.counts.join(", ")} times as the data grows: fetch every row at once (inArray on the keys, a join, or db.query with relations)${statement.location ? ` instead of the loop at ${statement.location.file}:${statement.location.line}` : ""}`,
			location: statement.location,
			statement: statement.fingerprint,
			fingerprint: findingFingerprint("n_plus_one_scaling", statement.fingerprint, node),
		};
	});
}
