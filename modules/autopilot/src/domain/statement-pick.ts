import { statementEffect, tokenize } from "@packages/kit/sql-text";

const APPLICATION_VERBS = new Set(["SELECT", "WITH", "INSERT", "UPDATE", "DELETE", "MERGE"]);
const CATALOG = /\b(pg_[a-z_]+|information_schema)\b/i;

export const DEFAULT_TOP = 5;
export const MAX_TOP = 20;

export interface PickRule {
	top: number;
	readsOnly: boolean;
}

export function pickStatements(queries: readonly (string | null)[], { top, readsOnly }: PickRule): string[] {
	const picked = queries.filter(
		(query): query is string =>
			query !== null && isApplicationStatement(query) && !(readsOnly && changesOrLocks(query)),
	);

	return [...new Set(picked)].slice(0, top);
}

export function changesOrLocks(query: string): boolean {
	return statementEffect(tokenize(query)) !== "read";
}

function isApplicationStatement(query: string): boolean {
	const [first] = tokenize(query);

	return APPLICATION_VERBS.has(first?.text.toUpperCase() ?? "") && !CATALOG.test(query);
}
