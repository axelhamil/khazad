import type { Candidate } from "../../domain/candidates.ts";

interface DdlRequest {
	repo: string;
	schema: string[];
	candidate: Candidate;
	name: string;
}

/**
 * The Drizzle module's rendering of an index: the migration SQL the repo's drizzle-kit generates and the
 * `index("name").on(table.prop, ...)` line, with the repo's property names, for the winner's index in the
 * target repo's Drizzle schema (`repo` and `schema` absolute paths).
 */
export interface DdlRenderer {
	render(input: DdlRequest): Promise<{ ddl: string; drizzleLine: string | null }>;
}
