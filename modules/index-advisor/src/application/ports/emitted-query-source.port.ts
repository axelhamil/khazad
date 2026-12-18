import type { CommandContext } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";

interface EmittedQuery {
	sql: string;
	params: unknown[];
}

/** Distinct statements a Drizzle snippet emits (build mode, first SQL and params of each), from the Drizzle module. */
export interface EmittedQuerySource {
	capture(input: { context: CommandContext<Session>; snippet: string; repo: string }): Promise<EmittedQuery[]>;
}
