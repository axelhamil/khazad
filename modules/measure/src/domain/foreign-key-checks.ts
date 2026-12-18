import { type Finding, FK_CHECK_MIN_PAGES } from "./plan-analysis.ts";

export interface ForeignKeyCheck {
	constraint: string;
	table: string;
	columns: string[];
	referenced: string;
	pages: number;
	calls: number;
	ms: number;
}

export function costlyChecks(checks: ForeignKeyCheck[]): ForeignKeyCheck[] {
	return checks.filter(({ pages, calls }) => pages * calls >= FK_CHECK_MIN_PAGES);
}

export function unindexedCheckFindings(checks: ForeignKeyCheck[]): Finding[] {
	return checks.map(({ constraint, table, columns, referenced, pages, calls, ms }) => ({
		rule: "fk_without_index",
		node: constraint,
		path: "",
		costMs: ms,
		buffers: pages * calls,
		numbers: { calls, scanned_pages: pages },
		hint: `each changed row of ${referenced} scans ${table}, which has no index on (${columns.join(", ")}): index the referencing columns, the plan does not show this scan`,
	}));
}
