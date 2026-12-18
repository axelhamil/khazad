import type { Candidate } from "../../domain/candidates.ts";

interface DdlRequest {
	repo: string;
	schema: string[];
	candidate: Candidate;
	name: string;
}

/**
 * An ORM module's rendering of an index: the migration SQL the repo's own tool generates (drizzle-kit,
 * prisma migrate diff) and the index line of its schema (`index("name").on(table.prop, ...)`,
 * `@@index([field, ...])`) with the repo's property or field names, for the winner's index in the target
 * repo (`repo` and `schema` absolute paths).
 */
export interface DdlRenderer {
	render(input: DdlRequest): Promise<{ ddl: string; line: string | null }>;
}
