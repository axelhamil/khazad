import { type CommandContext, listOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { findingFingerprint, statementFingerprint } from "@packages/kit/fingerprint";
import { truncate } from "@packages/kit/format";
import { planlessFinding } from "@packages/kit/planless-finding";
import { groupQueries, type QueryGroup } from "@packages/kit/query-groups";
import type { Session } from "@packages/pg/connection";
import type { RunSetup } from "@packages/pg/repo-driver";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import { type ScaledStatement, scalesWithData } from "../domain/scaling.ts";
import { captureDrizzle } from "./drizzle-capture.ts";
import type { RepoDrizzle } from "./drizzle-runtime.ts";

const SCALE_OPTION = "scale-setup";
const TOO_FEW_SCALES = "--scale-setup needs at least two scripts, smallest data first.";

export interface ScaledCapture {
	repo: RepoDrizzle;
	scales: string[];
	statements: ScaledStatement[];
	groups: QueryGroup[];
}

export function scaleScripts(measurer: QueryMeasurer, context: CommandContext<Session>): RunSetup[] {
	const paths = listOption(context.values, SCALE_OPTION);

	if (paths.length === 0) return [];

	if (paths.length < 2) throw new UsageError(TOO_FEW_SCALES);

	return measurer.scripts(paths, SCALE_OPTION, context);
}

export async function captureScales(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	input: { snippet: string; repo: string; scripts: RunSetup[] },
): Promise<ScaledCapture> {
	const runs: { repo: RepoDrizzle; groups: QueryGroup[] }[] = [];

	for (const script of input.scripts) {
		const { repo, captured } = await captureDrizzle(measurer, context, input.snippet, input.repo, script);

		if (captured.before || captured.after)
			throw new UsageError("--scale-setup counts queries: { before, after } is for khazad drizzle without it.");

		runs.push({ repo, groups: groupQueries(captured.queries) });
	}

	const last = runs.at(-1);

	if (!last) throw new UsageError(TOO_FEW_SCALES);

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

export function scalingFindings(statements: ScaledStatement[]) {
	return statements.filter(scalesWithData).map((statement) => {
		const node = truncate(statement.sql, 60);

		return {
			...planlessFinding(
				"n_plus_one_scaling",
				node,
				`the statement runs ${statement.counts.join(", ")} times as the data grows: fetch every row at once (inArray on the keys, a join, or db.query with relations)${statement.location ? ` instead of the loop at ${statement.location.file}:${statement.location.line}` : ""}`,
				Object.fromEntries(statement.counts.map((count, scale) => [`calls_scale_${scale + 1}`, count])),
			),
			location: statement.location,
			statement: statement.fingerprint,
			fingerprint: findingFingerprint("n_plus_one_scaling", statement.fingerprint, node),
		};
	});
}
