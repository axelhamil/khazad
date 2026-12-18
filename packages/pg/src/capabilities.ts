import { num, str } from "@packages/kit/values";
import type { Tx } from "./connection.ts";

/** EXPLAIN options khazad knows how to use, each gated by a live probe of the server. */
export type ExplainOption = "WAL" | "GENERIC_PLAN" | "SERIALIZE" | "MEMORY" | "IO";

interface ExplainOptionSpec {
	name: ExplainOption;
	since: number;
	needsAnalyze: boolean;
}

/**
 * EXPLAIN options by first major version that has them. The table is only a prior: each option is
 * probed on the live server and only what the server accepts is used.
 */
export const EXPLAIN_OPTIONS: readonly ExplainOptionSpec[] = [
	{ name: "WAL", since: 13, needsAnalyze: true },
	{ name: "GENERIC_PLAN", since: 16, needsAnalyze: false },
	{ name: "SERIALIZE", since: 17, needsAnalyze: true },
	{ name: "MEMORY", since: 17, needsAnalyze: false },
	{ name: "IO", since: 19, needsAnalyze: true },
];

/** A planner behaviour introduced by a major version, and what it changes for reading a plan. */
export interface PlannerFeature {
	since: number;
	feature: string;
	consequence: string;
}

/**
 * Planner and server behaviors that change what to propose: below `since`, rewrite the query instead.
 */
export const PLANNER_FEATURES: readonly PlannerFeature[] = [
	{
		since: 13,
		feature: "incremental sort",
		consequence: "a presorted prefix index can serve ORDER BY a, b",
	},
	{
		since: 14,
		feature: "memoize",
		consequence: "nested loops can cache inner lookups",
	},
	{
		since: 16,
		feature: "pg_stat_io",
		consequence: "I/O stats per backend type",
	},
	{
		since: 17,
		feature: "faster = ANY(array) btree scans",
		consequence: "large IN lists are cheaper",
	},
	{
		since: 18,
		feature: "btree skip scan",
		consequence: "a composite index can serve a query without its leading column",
	},
	{
		since: 18,
		feature: "OR to = ANY",
		consequence: "col = a OR col = b becomes one index scan",
	},
	{
		since: 18,
		feature: "self-join elimination",
		consequence: "redundant self joins on a unique key are removed",
	},
	{
		since: 18,
		feature: "BUFFERS implied by ANALYZE",
		consequence: "EXPLAIN ANALYZE always shows buffers",
	},
	{
		since: 18,
		feature: "async I/O (io_method)",
		consequence: "cold reads are faster, compare warm runs",
	},
	{
		since: 19,
		feature: "NOT IN to anti-join",
		consequence: "NOT IN (subquery) no longer needs a NOT EXISTS rewrite",
	},
	{
		since: 19,
		feature: "JIT off by default",
		consequence: "JIT findings come from an explicit setting",
	},
];

/** What the connected server is and accepts: version, probed EXPLAIN options, planner features of its major. */
export interface Capabilities {
	version: string;
	versionNum: number;
	major: number;
	explainOptions: ExplainOption[];
	expectedButRefused: ExplainOption[];
	buffersImplied: boolean;
	plannerFeatures: PlannerFeature[];
}

/**
 * Reads `server_version_num` and probes each EXPLAIN option once inside a savepoint.
 * Contract: runs only `EXPLAIN ... SELECT 1`, so it is safe in a read-only transaction.
 */
export async function detectCapabilities(tx: Tx): Promise<Capabilities> {
	const [row] = await tx.rows(
		"SELECT current_setting('server_version') AS version, current_setting('server_version_num')::int AS num",
	);
	const versionNum = row ? num(row, "num") : 0;
	const major = Math.floor(versionNum / 10000);
	const explainOptions = await probeExplainOptions(tx);

	return {
		version: row ? str(row, "version") : "unknown",
		versionNum,
		major,
		explainOptions,
		expectedButRefused: EXPLAIN_OPTIONS.filter(
			(option) => option.since <= major && !explainOptions.includes(option.name),
		).map((option) => option.name),
		buffersImplied: major >= 18,
		plannerFeatures: PLANNER_FEATURES.filter((feature) => feature.since <= major),
	};
}

async function probeExplainOptions(tx: Tx): Promise<ExplainOption[]> {
	const accepted: ExplainOption[] = [];

	for (const option of EXPLAIN_OPTIONS) {
		const prefix = option.needsAnalyze ? "ANALYZE, " : "";

		if (await tx.attempt(`EXPLAIN (${prefix}${option.name}) SELECT 1`)) accepted.push(option.name);
	}

	return accepted;
}

/** True when the live server accepted the EXPLAIN option. */
export function supports(capabilities: Capabilities, option: ExplainOption): boolean {
	return capabilities.explainOptions.includes(option);
}
