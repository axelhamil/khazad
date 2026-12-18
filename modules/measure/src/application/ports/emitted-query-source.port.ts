import type { CommandContext } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { SourceLocation } from "../../domain/plan-analysis.ts";

interface DrizzleCaptureInput {
	context: CommandContext<Session>;
	snippet: string;
	repo: string;
}

interface EmittedQuery {
	sql: string;
	params: unknown[];
	count: number;
	source: string;
	location?: SourceLocation;
}

/** ORM versions and migrator behavior of a package, one line each, for the dossier environment. */
export interface EmittedQueryEnvironment {
	orm: string;
	kit: string;
	driver: string;
	migrator: string;
}

/**
 * Statements an ORM snippet really emits, grouped by normalized SQL, and the ORM facts of its package.
 * Contract: `capture` refuses a snippet that returns `{ before, after }` (that is a comparison, not queries).
 */
export interface EmittedQuerySource {
	capture(input: DrizzleCaptureInput): Promise<EmittedQuery[]>;
	environment(repo: string): Promise<EmittedQueryEnvironment>;
}
