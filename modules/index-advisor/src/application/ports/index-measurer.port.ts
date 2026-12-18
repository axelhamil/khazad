import type { CommandResult } from "@packages/contract/outputs";
import type { CommandContext, OptionSpec } from "@packages/kit/command";
import type { JsonObject } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";

export type Verdict = CommandResult<"compare">["verdict"];

export interface AdviceQuery {
	context: CommandContext<Session>;
	query: MeasuredQuery;
	params: unknown[];
}

export interface HypotheticalCost {
	ddl: string;
	cost: number;
	used: boolean;
}

export interface IndexMeasurer {
	readonly options: OptionSpec;
	readQuery(context: CommandContext<Session>): Promise<{ query: MeasuredQuery; params: unknown[] }>;
	readAlsoParams(context: CommandContext<Session>): unknown[][];
	verbosePlan(session: Session, input: AdviceQuery): Promise<JsonObject>;
	unindexedForeignKeys(session: Session, input: AdviceQuery): Promise<{ table: string; columns: string[] }[]>;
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
