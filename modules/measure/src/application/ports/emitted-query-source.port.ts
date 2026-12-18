import type { CommandContext } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";

/** Which snippet to run and in which package: the command context carries --run, --schema, --driver and --setup. */
export interface DrizzleCaptureInput {
	context: CommandContext<Session>;
	snippet: string;
	repo: string;
}

/** One distinct statement an ORM emitted: its first SQL and params, how many times it ran, how it was captured. */
export interface EmittedQuery {
	sql: string;
	params: unknown[];
	count: number;
	source: string;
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
