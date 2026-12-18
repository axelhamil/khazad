import type { CommandContext } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";

interface EmittedQuery {
	sql: string;
	params: unknown[];
}

export interface EmittedQuerySource {
	capture(input: {
		context: CommandContext<Session>;
		snippet: string;
		repo: string;
		schema?: string;
	}): Promise<EmittedQuery[]>;
}
