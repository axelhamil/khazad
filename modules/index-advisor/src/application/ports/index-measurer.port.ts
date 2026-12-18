import type { CommandResult } from "@packages/contract/outputs";
import type { CommandContext, OptionSpec } from "@packages/kit/command";
import type { JsonObject } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";

/** Keep or reject decision of a measured index, decided on buffers, with the rule that fired. */
export type Verdict = CommandResult<"compare">["verdict"];

/** The query to advise on, its parameters and the command context that carries the measurement options. */
export interface AdviceQuery {
	context: CommandContext<Session>;
	query: MeasuredQuery;
	params: unknown[];
}

/** The planner cost of the query with one hypothetical index, and whether the plan used it. */
export interface HypotheticalCost {
	ddl: string;
	cost: number;
	used: boolean;
}

/**
 * The measure module's capabilities the advisor needs, every call in rolled-back transactions:
 * the query and its options, the other param sets of `--also-params`, its VERBOSE plan (schema-qualified relations, for the column uses, planned
 * only, never executed), a real index measured against the baseline with the
 * buffers verdict, and hypothetical indexes (hypopg) planned one by one.
 */
export interface IndexMeasurer {
	readonly options: OptionSpec;
	readQuery(context: CommandContext<Session>): Promise<{ query: MeasuredQuery; params: unknown[] }>;
	readAlsoParams(context: CommandContext<Session>): unknown[][];
	verbosePlan(session: Session, input: AdviceQuery): Promise<JsonObject>;
	withIndexes(
		session: Session,
		input: AdviceQuery,
		ddls: string[],
	): Promise<{ verdict: Verdict; indexSizeBytes: number }>;
	hypothetical(
		session: Session,
		input: AdviceQuery,
		ddls: string[],
	): Promise<{ method: "hypopg" | "unavailable"; costs: HypotheticalCost[] }>;
}
