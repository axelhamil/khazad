import type { JsonObject } from "@packages/kit/values";
import type { ForeignKeyCheck } from "./foreign-key-checks.ts";
import type { Finding } from "./plan-analysis.ts";
import type { TableChanges } from "./write-effects.ts";

export type PlanMode = "custom" | "generic";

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
	triggerBuffers?: number;
	walRecords?: number;
	walBytes?: number;
	walFpi?: number;
	rows: number;
}

export function runBuffers(values: Pick<RunMetrics, "sharedHit" | "sharedRead" | "triggerBuffers">): number {
	return values.sharedHit + values.sharedRead + (values.triggerBuffers ?? 0);
}

export function warmRuns<T>(runs: T[]): T[] {
	return runs.length > 1 ? runs.slice(1) : runs;
}

export interface TimedRound {
	before: number[];
	after: number[];
}

export interface CreatedIndex {
	name: string;
	ddl: string;
	sizeBytes: number;
	used: boolean;
	table: string;
	visibleShare: number;
	indexOnly: boolean;
}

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
	changes?: TableChanges[];
	unseenWrites?: string[];
	unindexedChecks: ForeignKeyCheck[];
	resultHash: string | undefined;
	genericShape: string | undefined;
	switchesToGeneric: boolean | undefined;
	indexes: CreatedIndex[];
	indexesUsed: string[];
}
