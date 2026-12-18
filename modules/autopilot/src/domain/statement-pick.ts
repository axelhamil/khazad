const READ_QUERY = /^\s*(select|with)\b/i;
const CATALOG = /\b(pg_[a-z_]+|information_schema)\b/i;

export const DEFAULT_TOP = 5;
export const MAX_TOP = 20;

export function pickStatements(queries: readonly (string | null)[], top: number): string[] {
	const readable = queries.filter((query): query is string => query !== null && isApplicationRead(query));

	return [...new Set(readable)].slice(0, top);
}

function isApplicationRead(query: string): boolean {
	return READ_QUERY.test(query) && !CATALOG.test(query);
}
