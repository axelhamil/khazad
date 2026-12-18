import type { RuleId } from "@packages/contract/rule-ids";
import { planChildren } from "@packages/kit/plan-columns";
import { quoteIdentifier } from "@packages/kit/sql-text";
import { compareText, isObject, type JsonObject, num, optNum, optStr, str } from "@packages/kit/values";

const NODE_MIN_SHARE = 0.01;
const SEQ_SCAN_MIN_PAGES = 1000;
const SEQ_SCAN_MIN_FILTERED_SHARE = 0.9;
const INDEX_FILTER_FACTOR = 10;
const INDEX_FILTER_MIN_REMOVED = 1000;
const ESTIMATE_ERROR_FACTOR = 10;
const ESTIMATE_MIN_ROW_GAP = 100;
const PASS_THROUGH_NODES = new Set([
	"Limit",
	"Gather",
	"Gather Merge",
	"Sort",
	"Incremental Sort",
	"Materialize",
	"Memoize",
	"Hash",
	"Unique",
	"Result",
	"ModifyTable",
]);
const STREAMING_NODES = new Set([
	"Nested Loop",
	"Hash Join",
	"Merge Join",
	"Gather",
	"Gather Merge",
	"Append",
	"Merge Append",
	"Subquery Scan",
	"Result",
	"Unique",
	"Memoize",
]);
const ONCE_RELATIONSHIPS = new Set(["InitPlan", "SubPlan"]);
const WHOLE_INNER_JOINS = new Set(["Nested Loop", "Hash Join"]);
const NESTED_LOOP_MAX_INNER_LOOPS = 1000;
const HEAP_FETCH_MAX_SHARE = 0.1;
const MEMOIZE_MIN_HIT_RATIO = 0.5;
const MEMOIZE_MIN_LOOKUPS = 100;
const JIT_SHORT_QUERY_MS = 1000;
const PLANNING_MIN_MS = 1;
const TRIGGER_MAX_SHARE = 0.1;
const SHARED_READ_MIN_BLOCKS = 100;
const SERIALIZE_MAX_SHARE = 0.3;
const STALE_MOD_SHARE = 0.1;
const SMALL_MAX_ROWS = 10_000;
const SMALL_MAX_PAGES = 500;
export const GENERIC_WORSE_FACTOR = 1.5;
const DEEP_OFFSET_MIN_SKIPPED = 1000;
const JOIN_FILTER_FACTOR = 10;
const JOIN_FILTER_MIN_REMOVED = 1000;
const HASH_AGG_MIN_DISK_KB = 1000;

/**
 * Every finding threshold with what it means, printed by `investigate --help` so a dossier can be
 * reproduced and argued from the same numbers.
 */
export const FINDING_THRESHOLDS: readonly [string, number, string][] = [
	["NODE_MIN_SHARE", NODE_MIN_SHARE, "nodes under this share of the plan buffers and of the plan rows are ignored"],
	["SEQ_SCAN_MIN_PAGES", SEQ_SCAN_MIN_PAGES, "seq_scan_selective_filter: pages read at least"],
	["SEQ_SCAN_MIN_FILTERED_SHARE", SEQ_SCAN_MIN_FILTERED_SHARE, "seq_scan_selective_filter: share of rows removed"],
	["INDEX_FILTER_FACTOR", INDEX_FILTER_FACTOR, "index_filter_removes_most_rows: removed > returned x"],
	["INDEX_FILTER_MIN_REMOVED", INDEX_FILTER_MIN_REMOVED, "index_filter_removes_most_rows: rows removed at least"],
	["ESTIMATE_ERROR_FACTOR", ESTIMATE_ERROR_FACTOR, "estimate_off: estimated/actual rows off by x"],
	["ESTIMATE_MIN_ROW_GAP", ESTIMATE_MIN_ROW_GAP, "estimate_off: absolute row gap at least"],
	["NESTED_LOOP_MAX_INNER_LOOPS", NESTED_LOOP_MAX_INNER_LOOPS, "nested_loop_many_inner_loops: loops above"],
	["HEAP_FETCH_MAX_SHARE", HEAP_FETCH_MAX_SHARE, "index_only_scan_heap_fetches: heap fetches / rows above"],
	["MEMOIZE_MIN_HIT_RATIO", MEMOIZE_MIN_HIT_RATIO, "memoize_low_hit_ratio: hit ratio under"],
	["MEMOIZE_MIN_LOOKUPS", MEMOIZE_MIN_LOOKUPS, "memoize_low_hit_ratio: lookups at least"],
	["JIT_SHORT_QUERY_MS", JIT_SHORT_QUERY_MS, "jit_on_short_query: execution under (ms)"],
	["PLANNING_MIN_MS", PLANNING_MIN_MS, "planning_exceeds_execution: planning at least (ms)"],
	["TRIGGER_MAX_SHARE", TRIGGER_MAX_SHARE, "trigger_time: trigger share of execution above"],
	["SHARED_READ_MIN_BLOCKS", SHARED_READ_MIN_BLOCKS, "shared_read_on_warm_runs: warm reads at least"],
	["SERIALIZE_MAX_SHARE", SERIALIZE_MAX_SHARE, "serialize_heavy: serialization share above"],
	[
		"STALE_MOD_SHARE",
		STALE_MOD_SHARE,
		"stale_stats: rows modified since ANALYZE / rows above, and pages grew, live rows fell by this share or VACUUM ran since",
	],
	["SMALL_MAX_ROWS", SMALL_MAX_ROWS, "small_data: rows under"],
	["SMALL_MAX_PAGES", SMALL_MAX_PAGES, "small_data: pages under"],
	["GENERIC_WORSE_FACTOR", GENERIC_WORSE_FACTOR, "generic_plan_worse: generic buffers / custom buffers above"],
	["DEEP_OFFSET_MIN_SKIPPED", DEEP_OFFSET_MIN_SKIPPED, "deep_offset: rows a Limit reads then skips at least"],
	["JOIN_FILTER_FACTOR", JOIN_FILTER_FACTOR, "join_filter_removes_most_rows: removed > returned x"],
	["JOIN_FILTER_MIN_REMOVED", JOIN_FILTER_MIN_REMOVED, "join_filter_removes_most_rows: rows removed at least"],
	["HASH_AGG_MIN_DISK_KB", HASH_AGG_MIN_DISK_KB, "hash_aggregate_spills: kB written to disk at least"],
];

export interface SourceLocation {
	file: string;
	line: number;
}

export interface Finding {
	rule: RuleId;
	node: string;
	path: string;
	costMs: number;
	buffers: number;
	numbers: Record<string, number>;
	hint: string;
	location?: SourceLocation;
	fingerprint?: string;
	statement?: string;
}

export interface TriggerTime {
	name: string;
	relation: string;
	ms: number;
	calls: number;
}

export interface PlanSummary {
	executionMs: number;
	planningMs: number;
	warmSharedHit: number;
	warmSharedRead: number;
	jitMs: number | undefined;
	serializeMs: number | undefined;
	triggers: TriggerTime[];
}

interface VisitedNode {
	node: JsonObject;
	label: string;
	path: string;
	parentType: string | undefined;
	timeMs: number;
	limitCut: boolean;
}

type NodeRule = (visited: VisitedNode) => Finding | undefined;

/**
 * Reads an EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) plan and returns the findings worth acting on,
 * ignoring nodes that carry less than `NODE_MIN_SHARE` of both the plan buffers and the plan rows (red herrings).
 * Contract: deterministic, the gate reads buffers and rows only, never a time; node findings in `compareFindings`
 * order (buffers, never time), then plan-level findings.
 */
export function analyzePlan(root: JsonObject, summary: PlanSummary): Finding[] {
	const visits = visitPlan(root);
	const isSignificant = significance(root, visits);
	const nodeFindings = visits
		.filter((visited) => isSignificant(visited.node))
		.flatMap((visited) => NODE_RULES.map((rule) => rule(visited)).filter(isFinding))
		.sort(compareFindings);

	return [...nodeFindings, ...planFindings(summary)];
}

function significance(root: JsonObject, visits: VisitedNode[]): (node: JsonObject) => boolean {
	const totalBuffers = nodeBuffers(root);
	const totalRows = visits.reduce((total, visited) => total + nodeRows(visited.node), 0);

	return (node) =>
		totalBuffers === 0 ||
		nodeBuffers(node) >= totalBuffers * NODE_MIN_SHARE ||
		nodeRows(node) >= totalRows * NODE_MIN_SHARE;
}

function nodeBuffers(node: JsonObject): number {
	return num(node, "Shared Hit Blocks") + num(node, "Shared Read Blocks");
}

function nodeRows(node: JsonObject): number {
	return num(node, "Actual Rows") * num(node, "Actual Loops");
}

/**
 * Total order of findings: node buffers (shared hit + read, deterministic for the same data) descending,
 * then rule id, node path and node label ascending. Time is shown but never decides the order: it is noisy.
 */
export function compareFindings(a: Finding, b: Finding): number {
	return (
		b.buffers - a.buffers || compareText(a.rule, b.rule) || compareText(a.path, b.path) || compareText(a.node, b.node)
	);
}

/**
 * What the catalog says of a table: `name` its display name, `schema` and `table` its catalog names,
 * `rows` and `pages` as the last ANALYZE or VACUUM left them (`reltuples`, `relpages`), `currentPages`
 * its size now, `liveRows` and `modifiedSinceAnalyze` the cumulative statistics counters
 * (`n_live_tup`, `n_mod_since_analyze`).
 */
export interface TableFacts {
	name: string;
	schema: string;
	table: string;
	rows: number;
	pages: number;
	currentPages: number;
	liveRows: number;
	vacuumedSinceAnalyze: boolean;
	hasStats: boolean;
	modifiedSinceAnalyze: number;
}

/**
 * Statistics are stale when the table was never analyzed, or when more than `STALE_MOD_SHARE` of its
 * rows changed since ANALYZE and the table shows it: it grew by that share in pages (inserts,
 * updates), lost that share of its live rows (deletes), or was vacuumed since, which resets `relpages`
 * and `reltuples` to the new data. The counters alone cannot decide: since PostgreSQL 15 a session
 * flushes its pending counters after its own ANALYZE reset them, so a seed that ends with ANALYZE
 * leaves `n_mod_since_analyze` and `n_live_tup` inflated by its own writes, while its pages match
 * `relpages` and its live rows never fall under `reltuples`.
 * Still missed: CREATE INDEX after a bulk insert (it resets `relpages` and `reltuples` like VACUUM).
 * Still missed: updates that fit in existing pages (HOT with free space), no growth to see.
 * Still missed: deletes after a same session seed, hidden by its inflated `n_live_tup`.
 * Still fired: a same session seed then VACUUM, until the next ANALYZE or autoanalyze.
 */
export function hasStaleStats(table: TableFacts): boolean {
	if (!table.hasStats) return true;

	if (table.modifiedSinceAnalyze <= table.rows * STALE_MOD_SHARE) return false;

	const grew = table.currentPages > table.pages * (1 + STALE_MOD_SHARE);
	const shrank = table.liveRows < table.rows * (1 - STALE_MOD_SHARE);

	return grew || shrank || table.vacuumedSinceAnalyze;
}

/** Data too small for a plan to mean anything: under `SMALL_MAX_ROWS` rows or `SMALL_MAX_PAGES` pages. */
export function isSmallData(table: Pick<TableFacts, "rows" | "pages">): boolean {
	return table.rows < SMALL_MAX_ROWS || table.pages < SMALL_MAX_PAGES;
}

/**
 * Findings on the tables a plan reads: missing or stale statistics, and data too small for the plan
 * to mean anything (seed realistic volumes first).
 */
export function tableFindings(tables: TableFacts[]): Finding[] {
	return tables.flatMap((table) => {
		const found: Finding[] = [];
		const base = { node: table.name, path: "", costMs: 0, buffers: 0 };
		const sqlName = `${quoteIdentifier(table.schema)}.${quoteIdentifier(table.table)}`;

		if (hasStaleStats(table))
			found.push({
				...base,
				rule: "stale_stats",
				numbers: {
					rows: table.rows,
					live_rows: table.liveRows,
					pages: table.pages,
					current_pages: table.currentPages,
					modified_since_analyze: table.modifiedSinceAnalyze,
					vacuumed_since_analyze: table.vacuumedSinceAnalyze ? 1 : 0,
				},
				hint: table.hasStats
					? `more than ${STALE_MOD_SHARE * 100} % of rows changed since ANALYZE and the table grew, shrank or was vacuumed since: estimates may be off, ANALYZE ${sqlName}`
					: `no statistics: ANALYZE ${sqlName} (or --analyze) before trusting the plan`,
			});

		if (isSmallData(table))
			found.push({
				...base,
				rule: "small_data",
				numbers: { rows: table.rows, pages: table.pages },
				hint: `under ${SMALL_MAX_ROWS} rows or ${SMALL_MAX_PAGES} pages the plan is not meaningful: seed a realistic volume (--setup)`,
			});

		return found;
	});
}

function isFinding(value: Finding | undefined): value is Finding {
	return value !== undefined;
}

/**
 * Flattens a plan tree into nodes with a readable label, a child-index path and inclusive time.
 */
export function visitPlan(root: JsonObject): VisitedNode[] {
	const visited: VisitedNode[] = [];
	const walk = (node: JsonObject, path: string, parentType: string | undefined, limitCut: boolean) => {
		visited.push({
			node,
			label: nodeLabel(node),
			path,
			parentType,
			timeMs: nodeTime(node),
			limitCut,
		});

		planChildren(node).forEach((child, index) => {
			walk(child, `${path}.${index}`, str(node, "Node Type"), passesLimitCut(node, child, limitCut));
		});
	};

	walk(root, "0", undefined, false);

	return visited;
}

function passesLimitCut(parent: JsonObject, child: JsonObject, parentCut: boolean): boolean {
	const type = str(parent, "Node Type");
	const relationship = optStr(child, "Parent Relationship");

	if (relationship && ONCE_RELATIONSHIPS.has(relationship)) return false;

	if (type === "Limit") return relationship === "Outer" && num(parent, "Actual Rows") >= num(parent, "Plan Rows");

	if (WHOLE_INNER_JOINS.has(type) && relationship === "Inner") return false;

	return parentCut && STREAMING_NODES.has(type);
}

/** The indexes the plan reads with an Index Only Scan. */
export function indexOnlyScans(root: JsonObject): string[] {
	return visitPlan(root)
		.filter((visited) => str(visited.node, "Node Type") === "Index Only Scan")
		.map((visited) => str(visited.node, "Index Name"));
}

/** Every index name the plan reads, including bitmap index scans under a heap scan. */
export function indexesUsed(root: JsonObject): string[] {
	return visitPlan(root)
		.map((visited) => optStr(visited.node, "Index Name"))
		.filter((name): name is string => name !== undefined);
}

function nodeLabel(node: JsonObject): string {
	const type = str(node, "Node Type");
	const relation = optStr(node, "Relation Name");
	const alias = optStr(node, "Alias");
	const index = optStr(node, "Index Name");
	const cte = optStr(node, "CTE Name");
	const target = relation ? ` on ${relation}${alias && alias !== relation ? ` ${alias}` : ""}` : "";
	const using = index ? ` using ${index}` : "";
	const cteName = cte ? ` ${cte}` : "";

	return `${type}${target}${using}${cteName}`;
}

function nodeTime(node: JsonObject): number {
	return num(node, "Actual Total Time") * num(node, "Actual Loops");
}

function finding(visited: VisitedNode, rule: RuleId, numbers: Record<string, number>, hint: string): Finding {
	return {
		rule,
		node: visited.label,
		path: visited.path,
		costMs: round(visited.timeMs),
		buffers: nodeBuffers(visited.node),
		numbers,
		hint,
	};
}

const seqScanSelective: NodeRule = (visited) => {
	const { node } = visited;

	if (str(node, "Node Type") !== "Seq Scan") return undefined;

	const pages = num(node, "Shared Hit Blocks") + num(node, "Shared Read Blocks");
	const removed = num(node, "Rows Removed by Filter");
	const rows = num(node, "Actual Rows");
	const filteredShare = removed + rows === 0 ? 0 : removed / (removed + rows);

	if (pages < SEQ_SCAN_MIN_PAGES || filteredShare <= SEQ_SCAN_MIN_FILTERED_SHARE) return undefined;

	return finding(
		visited,
		"seq_scan_selective_filter",
		{
			pages,
			rows_per_loop: rows,
			removed_per_loop: removed,
			filtered_pct: round(filteredShare * 100),
			ms: round(visited.timeMs),
		},
		`seq scan reads ${pages} pages to keep ${round((1 - filteredShare) * 100)} % of rows: an index on the filter columns (${optStr(node, "Filter") ?? "?"}) should serve it`,
	);
};

const indexFilterHeavy: NodeRule = (visited) => {
	const { node } = visited;
	const type = str(node, "Node Type");

	if (type !== "Index Scan" && type !== "Index Only Scan" && type !== "Bitmap Heap Scan") return undefined;

	const loops = num(node, "Actual Loops");
	const removed = num(node, "Rows Removed by Filter") * loops;
	const returned = num(node, "Actual Rows") * loops;

	if (removed < INDEX_FILTER_MIN_REMOVED || removed <= returned * INDEX_FILTER_FACTOR) return undefined;

	return finding(
		visited,
		"index_filter_removes_most_rows",
		{ removed, returned, ms: round(visited.timeMs) },
		`index fetches ${removed} rows the Filter (${optStr(node, "Filter") ?? "?"}) then discards: add those columns to the index so they become an Index Cond`,
	);
};

const estimateOff: NodeRule = (visited) => {
	const { node } = visited;
	const loops = num(node, "Actual Loops");

	if (loops === 0 || PASS_THROUGH_NODES.has(str(node, "Node Type"))) return undefined;

	const estimated = num(node, "Plan Rows") * loops;
	const actual = num(node, "Actual Rows") * loops;
	const ratio = Math.max(estimated, 1) / Math.max(actual, 1);

	if (ratio < ESTIMATE_ERROR_FACTOR && ratio > 1 / ESTIMATE_ERROR_FACTOR) return undefined;

	if (visited.limitCut && estimated > actual) return undefined;

	if (Math.abs(estimated - actual) < ESTIMATE_MIN_ROW_GAP) return undefined;

	const direction = ratio > 1 ? "over" : "under";

	return finding(
		visited,
		"estimate_off",
		{
			estimated_rows: estimated,
			actual_rows: actual,
			factor: round(ratio > 1 ? ratio : 1 / ratio),
			ms: round(visited.timeMs),
		},
		`planner ${direction}estimates rows ${round(ratio > 1 ? ratio : 1 / ratio)}x: stale ANALYZE, skew or correlated columns (CREATE STATISTICS, SET STATISTICS)`,
	);
};

const nestedLoopInner: NodeRule = (visited) => {
	const { node } = visited;
	const loops = num(node, "Actual Loops");

	if (visited.parentType !== "Nested Loop" || str(node, "Parent Relationship") !== "Inner") return undefined;

	if (loops <= NESTED_LOOP_MAX_INNER_LOOPS) return undefined;

	return finding(
		visited,
		"nested_loop_many_inner_loops",
		{ loops, ms: round(visited.timeMs) },
		`inner side of a nested loop runs ${loops} times: check the outer estimate, a hash join or an index on the join key`,
	);
};

const sortSpill: NodeRule = (visited) => {
	const { node } = visited;
	const method = str(node, "Sort Method");
	const spaceType = str(node, "Sort Space Type");

	if (str(node, "Node Type") !== "Sort" && !method) return undefined;

	if (spaceType !== "Disk" && !method.startsWith("external")) return undefined;

	return finding(
		visited,
		"sort_spills_to_disk",
		{ space_kb: num(node, "Sort Space Used"), ms: round(visited.timeMs) },
		`sort spills to disk (${method}): an index in the ORDER BY order, fewer columns, or SET LOCAL work_mem for this query`,
	);
};

const hashBatches: NodeRule = (visited) => {
	const { node } = visited;
	const batches = num(node, "Hash Batches");

	if (str(node, "Node Type") !== "Hash" || batches <= 1) return undefined;

	return finding(
		visited,
		"hash_multiple_batches",
		{
			batches,
			original_batches: num(node, "Original Hash Batches"),
			peak_kb: num(node, "Peak Memory Usage"),
			ms: round(visited.timeMs),
		},
		`hash table split into ${batches} batches (spills): reduce the hashed side or raise work_mem with SET LOCAL`,
	);
};

const lossyBlocks: NodeRule = (visited) => {
	const { node } = visited;
	const lossy = num(node, "Lossy Heap Blocks");

	if (lossy === 0) return undefined;

	return finding(
		visited,
		"bitmap_lossy_blocks",
		{
			lossy_blocks: lossy,
			exact_blocks: num(node, "Exact Heap Blocks"),
			ms: round(visited.timeMs),
		},
		"bitmap went lossy (work_mem too small for the bitmap): rows are rechecked, a more selective index or more work_mem",
	);
};

const heapFetches: NodeRule = (visited) => {
	const { node } = visited;

	if (str(node, "Node Type") !== "Index Only Scan") return undefined;

	const fetches = num(node, "Heap Fetches");
	const rows = num(node, "Actual Rows") * num(node, "Actual Loops");

	if (rows === 0 || fetches / rows <= HEAP_FETCH_MAX_SHARE) return undefined;

	return finding(
		visited,
		"index_only_scan_heap_fetches",
		{ heap_fetches: fetches, rows, ms: round(visited.timeMs) },
		"index only scan still visits the heap: visibility map not current, the table needs VACUUM (autovacuum tuning)",
	);
};

const memoizeHitRatio: NodeRule = (visited) => {
	const { node } = visited;

	if (str(node, "Node Type") !== "Memoize") return undefined;

	const hits = num(node, "Cache Hits");
	const misses = num(node, "Cache Misses");
	const lookups = hits + misses;

	if (lookups < MEMOIZE_MIN_LOOKUPS || hits / lookups >= MEMOIZE_MIN_HIT_RATIO) return undefined;

	return finding(
		visited,
		"memoize_low_hit_ratio",
		{
			hits,
			misses,
			evictions: num(node, "Cache Evictions"),
			hit_pct: round((hits / lookups) * 100),
			ms: round(visited.timeMs),
		},
		"memoize mostly misses: its cost is wasted, the join key is too distinct for caching",
	);
};

const cteMaterialized: NodeRule = (visited) => {
	if (str(visited.node, "Node Type") !== "CTE Scan") return undefined;

	return finding(
		visited,
		"cte_materialized",
		{ ms: round(visited.timeMs) },
		"CTE is materialized: predicates are not pushed into it; use NOT MATERIALIZED if it is referenced once",
	);
};

const deepOffset: NodeRule = (visited) => {
	const { node } = visited;

	if (str(node, "Node Type") !== "Limit") return undefined;

	const fetched = planChildren(node)
		.filter((child) => str(child, "Parent Relationship") === "Outer")
		.reduce((total, child) => total + num(child, "Actual Rows") * num(child, "Actual Loops"), 0);
	const returned = num(node, "Actual Rows") * num(node, "Actual Loops");
	const skipped = fetched - returned;

	if (skipped < DEEP_OFFSET_MIN_SKIPPED) return undefined;

	return finding(
		visited,
		"deep_offset",
		{ skipped_rows: skipped, returned_rows: returned, ms: round(visited.timeMs) },
		`OFFSET reads ${skipped} rows to throw them away before returning ${returned}: keyset pagination (WHERE (sort_key, id) > ($last_key, $last_id) ORDER BY sort_key, id LIMIT n) reads only the page`,
	);
};

const joinFilterHeavy: NodeRule = (visited) => {
	const { node } = visited;
	const loops = num(node, "Actual Loops");
	const removed = num(node, "Rows Removed by Join Filter") * loops;
	const returned = num(node, "Actual Rows") * loops;

	if (removed < JOIN_FILTER_MIN_REMOVED || removed <= returned * JOIN_FILTER_FACTOR) return undefined;

	return finding(
		visited,
		"join_filter_removes_most_rows",
		{ removed, returned, ms: round(visited.timeMs) },
		`join builds ${removed} row pairs the Join Filter (${optStr(node, "Join Filter") ?? "?"}) then discards: add an equality condition on the join, or an index that serves it`,
	);
};

const hashAggregateSpill: NodeRule = (visited) => {
	const { node } = visited;
	const diskKb = num(node, "Disk Usage");

	if (str(node, "Node Type") !== "Aggregate" || str(node, "Strategy") !== "Hashed") return undefined;

	if (diskKb < HASH_AGG_MIN_DISK_KB) return undefined;

	return finding(
		visited,
		"hash_aggregate_spills",
		{ disk_kb: diskKb, batches: num(node, "HashAgg Batches"), ms: round(visited.timeMs) },
		`hash aggregate wrote ${diskKb} kB to disk: fewer groups (filter first, group on fewer columns) or raise work_mem with SET LOCAL`,
	);
};

const NODE_RULES: NodeRule[] = [
	seqScanSelective,
	indexFilterHeavy,
	estimateOff,
	nestedLoopInner,
	sortSpill,
	hashBatches,
	lossyBlocks,
	heapFetches,
	memoizeHitRatio,
	cteMaterialized,
	deepOffset,
	joinFilterHeavy,
	hashAggregateSpill,
];

function planFindings(summary: PlanSummary): Finding[] {
	const findings: Finding[] = [];
	const plan = (rule: RuleId, numbers: Record<string, number>, hint: string) =>
		findings.push({ rule, node: "query", path: "", costMs: 0, buffers: 0, numbers, hint });

	if (summary.jitMs !== undefined && summary.executionMs < JIT_SHORT_QUERY_MS)
		plan(
			"jit_on_short_query",
			{
				jit_ms: round(summary.jitMs),
				execution_ms: round(summary.executionMs),
			},
			"JIT compiles a short query: turn jit off for this connection or pool (jit=off), do not raise thresholds",
		);

	if (summary.planningMs > summary.executionMs && summary.planningMs >= PLANNING_MIN_MS)
		plan(
			"planning_exceeds_execution",
			{
				planning_ms: round(summary.planningMs),
				execution_ms: round(summary.executionMs),
			},
			"planning costs more than execution: too many partitions, joins or indexes, or use a prepared statement",
		);

	const triggerMs = summary.triggers.reduce((total, trigger) => total + trigger.ms, 0);

	if (triggerMs > summary.executionMs * TRIGGER_MAX_SHARE && triggerMs > 0)
		plan(
			"trigger_time",
			{
				trigger_ms: round(triggerMs),
				execution_ms: round(summary.executionMs),
			},
			`triggers take ${round((triggerMs / Math.max(summary.executionMs, 0.001)) * 100)} % (${summary.triggers.map((trigger) => trigger.name).join(", ")}): an FK check without an index on the referencing column?`,
		);

	if (summary.warmSharedRead > summary.warmSharedHit && summary.warmSharedRead >= SHARED_READ_MIN_BLOCKS)
		plan(
			"shared_read_on_warm_runs",
			{
				shared_read: summary.warmSharedRead,
				shared_hit: summary.warmSharedHit,
			},
			"warm runs still read more blocks from disk than cache: working set larger than shared_buffers, or a scan too wide",
		);

	if (summary.serializeMs !== undefined && summary.serializeMs > summary.executionMs * SERIALIZE_MAX_SHARE)
		plan(
			"serialize_heavy",
			{
				serialize_ms: round(summary.serializeMs),
				execution_ms: round(summary.executionMs),
			},
			"sending rows costs a large share of the time: select only the used columns (wide jsonb/text), paginate",
		);

	return findings;
}

/** Trigger timings of an EXPLAIN ANALYZE JSON result (FK checks appear here, not in the plan tree). */
export function triggerTimes(result: JsonObject): TriggerTime[] {
	const triggers = result.Triggers;

	if (!Array.isArray(triggers)) return [];

	return triggers.filter(isObject).map((trigger) => ({
		name: optStr(trigger, "Constraint Name") ?? str(trigger, "Trigger Name"),
		relation: str(trigger, "Relation"),
		ms: num(trigger, "Time"),
		calls: num(trigger, "Calls"),
	}));
}

/** JIT total time of an EXPLAIN ANALYZE JSON result, undefined when JIT did not run. */
export function jitTime(result: JsonObject): number | undefined {
	const jit = result.JIT;

	if (!isObject(jit)) return undefined;

	const timing = jit.Timing;

	return isObject(timing) ? optNum(timing, "Total") : undefined;
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}
