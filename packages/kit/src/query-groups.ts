import type { CallSite } from "./call-sites.ts";

/** One statement an ORM sent: its SQL, its params and, when tracked, the user line that started it. */
export interface CapturedQuery {
	sql: string;
	params: unknown[];
	location?: CallSite;
}

/** Captured statements sharing one normalized SQL: how many ran, and the first of them. */
export interface QueryGroup {
	sql: string;
	count: number;
	first: CapturedQuery;
}

/**
 * Groups captured queries by normalized SQL (whitespace collapsed): a statement executed K times
 * with different params is the N+1 signature.
 */
export function groupQueries(queries: CapturedQuery[]): QueryGroup[] {
	const groups = new Map<string, QueryGroup>();

	for (const query of queries) {
		const key = query.sql.replace(/\s+/g, " ").trim();
		const group = groups.get(key);

		if (group) group.count += 1;
		else groups.set(key, { sql: key, count: 1, first: query });
	}

	return [...groups.values()];
}
