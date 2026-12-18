import type { CommandResult } from "@packages/contract/outputs";
import type { CommandContext, CommandOutput, OptionSpec } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import { runComparison } from "./commands/compare.ts";
import { explainQuery } from "./commands/explain.ts";
import type { SourceLocation } from "./domain/plan-analysis.ts";
import { SETUP_SEED, type SetupScript } from "./infrastructure/measure.ts";
import type { CandidateChange } from "./services/comparison.ts";
import { MEASURE_OPTIONS, readSetups } from "./services/query-input.ts";

/**
 * What another module needs to measure SQL it produced: the measurement options it must accept,
 * the setup scripts and seed of a run, and explain or compare rendered as command output.
 * Modules that use it declare their own copy of this interface in `application/ports/`.
 */
export interface QueryMeasurer {
	readonly options: OptionSpec;
	readonly setupSeed: number;
	setups(context: CommandContext<Session>): SetupScript[];
	explain(
		context: CommandContext<Session>,
		query: MeasuredQuery,
		params: unknown[],
		location?: SourceLocation,
	): Promise<CommandOutput & { json: CommandResult<"explain"> }>;
	compare(
		context: CommandContext<Session>,
		query: MeasuredQuery,
		params: unknown[],
		candidate: CandidateChange,
		location?: SourceLocation,
	): Promise<CommandOutput & { json: CommandResult<"compare"> }>;
}

/** The measure module's QueryMeasurer, bound by the app to the ports of other modules. */
export const queryMeasurer: QueryMeasurer = {
	options: MEASURE_OPTIONS,
	setupSeed: SETUP_SEED,
	setups: (context) => readSetups(context.values, "setup", context.cwd),
	explain: explainQuery,
	compare: runComparison,
};
