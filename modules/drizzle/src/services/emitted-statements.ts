import type { CallSite } from "@packages/kit/call-sites";
import type { CommandContext } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { groupQueries } from "@packages/kit/query-groups";
import type { Session } from "@packages/pg/connection";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import { captureDrizzle } from "./drizzle-capture.ts";
import { readDrizzleEnv } from "./drizzle-facts.ts";

/**
 * A distinct statement a snippet emitted: first SQL and params, call count, capture mode, and with
 * --run the call site of its first call (file relative to the working directory, 1-based line).
 */
export interface EmittedStatement {
	sql: string;
	params: unknown[];
	count: number;
	source: string;
	location?: CallSite;
}

/** Drizzle ORM, kit, driver and migrator of a package, one display line each. */
export interface DrizzleSummary {
	orm: string;
	kit: string;
	driver: string;
	migrator: string;
}

/**
 * Runs a snippet like `khazad drizzle` (build mode, or --run rolled back) and groups what it emitted.
 * Contract: throws a UsageError when the snippet returns `{ before, after }`.
 */
export async function captureStatements(
	measurer: QueryMeasurer,
	input: { context: CommandContext<Session>; snippet: string; repo: string },
): Promise<EmittedStatement[]> {
	const { captured } = await captureDrizzle(measurer, input.context, input.snippet, input.repo);

	if (captured.before || captured.after)
		throw new UsageError("investigate takes queries, not { before, after }: compare them with khazad drizzle.");

	const source = captured.mode === "run" ? "drizzle --run (first call)" : "drizzle snippet (toSQL)";

	return groupQueries(captured.queries).map((group) => ({
		sql: group.first.sql,
		params: group.first.params,
		count: group.count,
		source,
		location: group.first.location,
	}));
}

/** Installed Drizzle facts of a package directory, summarized for the investigate dossier. */
export async function drizzleSummary(packageDir: string): Promise<DrizzleSummary> {
	const env = await readDrizzleEnv(packageDir);

	return {
		orm: `${env.drizzleOrm.version} (${env.drizzleOrm.line})`,
		kit: env.drizzleKit?.version ?? "not installed",
		driver: `${env.driver.name}: ${env.driver.package} ${env.driver.version}`,
		migrator: env.capabilities.migratorTransaction,
	};
}
