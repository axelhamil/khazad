import type { JsonObject } from "@packages/kit/values";
import type { Finding } from "./plan-analysis.ts";

/** Which plan `plan_cache_mode` forces for a parameterized query: built for the values, or generic. */
export type PlanMode = "custom" | "generic";

/** Timings and buffer counters of one EXPLAIN ANALYZE run; JIT and SERIALIZE fields stay undefined when the server has none. */
export interface RunMetrics {
	executionMs: number;
	planningMs: number;
	sharedHit: number;
	sharedRead: number;
	sharedDirtied: number;
	sharedWritten: number;
	tempRead: number;
	tempWritten: number;
	jitMs: number | undefined;
	serializeMs: number | undefined;
	serializeKb: number | undefined;
	rows: number;
}

/** Shared hit + read of a run: the reproducible cost of a run. */
export function runBuffers(values: Pick<RunMetrics, "sharedHit" | "sharedRead">): number {
	return values.sharedHit + values.sharedRead;
}

/** Warm runs: every run but the first (cold), or the only run when there is one. */
export function warmRuns<T>(runs: T[]): T[] {
	return runs.length > 1 ? runs.slice(1) : runs;
}

/**
 * An index a candidate created inside the rolled back transaction: its size, whether the plan used it, its
 * table, the share of the table's pages the visibility map marks all visible (`relallvisible / relpages`,
 * 1 for an empty table), and whether an index only scan on it can answer the query (planned with the
 * other scans disabled).
 */
export interface CreatedIndex {
	name: string;
	ddl: string;
	sizeBytes: number;
	used: boolean;
	table: string;
	visibleShare: number;
	indexOnly: boolean;
}

/** Everything one measured query yields: cold run, median of the warm runs, plan, findings and result fingerprint. */
export interface Measurement {
	mode: PlanMode;
	explainOptions: string[];
	cold: RunMetrics;
	median: RunMetrics;
	runs: RunMetrics[];
	findings: Finding[];
	plan: JsonObject;
	planShape: string;
	textPlan: string;
	hiddenPlanLines: number;
	rowCount: number;
	resultHash: string | undefined;
	genericShape: string | undefined;
	indexes: CreatedIndex[];
	indexesUsed: string[];
}
