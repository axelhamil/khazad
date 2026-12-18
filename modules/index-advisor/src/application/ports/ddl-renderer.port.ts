import type { Candidate } from "../../domain/candidates.ts";

interface DdlRequest {
	repo: string;
	schema: string[];
	candidate: Candidate;
	name: string;
}

export interface DdlRenderer {
	render(input: DdlRequest): Promise<{ ddl: string; line: string | null }>;
}
