interface DdlRequest {
	repo: string;
	schema: string[];
	candidate: { table: string; columns: { name: string; order: "asc" | "desc" }[] };
	name: string;
}

export interface DdlRenderer {
	render(input: DdlRequest): Promise<{ ddl: string; line: string | null }>;
}
