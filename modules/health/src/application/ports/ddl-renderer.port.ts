interface DdlRequest {
	repo: string;
	schema: string[];
	candidate: { table: string; columns: { name: string; order: "asc" | "desc" }[] };
	name: string;
}

/**
 * The Drizzle module's rendering of an index for the target repo (`repo` and `schema` absolute paths):
 * the migration SQL its drizzle-kit generates and the `index("name").on(table.prop, ...)` line.
 * Contract: throws a KhazadError when the repo has no such table or column.
 */
export interface DdlRenderer {
	render(input: DdlRequest): Promise<{ ddl: string; drizzleLine: string | null }>;
}
