import type { CommandResult } from "@packages/contract/outputs";
import type { CommandContext, CommandOutput, OptionSpec } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { CallSite } from "../../domain/call-site.ts";

interface SetupScript {
	label: string;
	sql: string;
}

interface CandidateChange {
	query: MeasuredQuery;
	params?: unknown[];
	indexes: string[];
	setupPaths: string[];
}

export interface QueryMeasurer {
	readonly options: OptionSpec;
	readonly setupSeed: number;
	setups(context: CommandContext<Session>): SetupScript[];
	explain(
		context: CommandContext<Session>,
		query: MeasuredQuery,
		params: unknown[],
		location?: CallSite,
	): Promise<CommandOutput & { json: CommandResult<"explain"> }>;
	compare(
		context: CommandContext<Session>,
		query: MeasuredQuery,
		params: unknown[],
		candidate: CandidateChange,
		location?: CallSite,
	): Promise<CommandOutput & { json: CommandResult<"compare"> }>;
}
