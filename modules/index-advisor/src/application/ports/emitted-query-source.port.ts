import type { CommandContext } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";

interface EmittedQuery {
	sql: string;
	params: unknown[];
}

/**
 * Distinct statements an ORM snippet emits (first SQL and params of each), from the Drizzle or the Prisma
 * module; `schema` is the Prisma schema path when given.
 */
export interface EmittedQuerySource {
	capture(input: {
		context: CommandContext<Session>;
		snippet: string;
		repo: string;
		schema?: string;
	}): Promise<EmittedQuery[]>;
}
