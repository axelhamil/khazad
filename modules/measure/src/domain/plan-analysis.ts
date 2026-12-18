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
const TRIGGER_MIN_MS = 1;
export const FK_CHECK_MIN_PAGES = 100;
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
	["TRIGGER_MIN_MS", TRIGGER_MIN_MS, "trigger_time: trigger time at least (ms)"],
	[
		"FK_CHECK_MIN_PAGES",
		FK_CHECK_MIN_PAGES,
		"fk_without_index on a measured write: pages its foreign key checks scan at least",
	],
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

interface TriggerTime {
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

type TableRule = (table: TableFacts) => Finding | undefined;

type PlanRule = (summary: PlanSummary) => Finding | undefined;

const WITHOUT_PLAN_NODE = { path: "", costMs: 0, buffers: 0 };

export function analyzePlan(root: JsonObject, summary: PlanSummary): Finding[] {
	const visits = visitPlan(root);
	const isSignificant = significance(root, visits);
	const nodeFindings = visits
		.filter((visited) => isSignificant(visited.node))
		.flatMap((visited) => NODE_RULES.map((rule) => rule(visited)).filter(isFinding))
		.sort(compareFindings);

	return [...nodeFindings, ...PLAN_RULES.map((rule) => rule(summary)).filter(isFinding)];
}

function significance(root: JsonObject, visits: VisitedNode[]): (node: JsonObject) => boolean {
	const totalBuffers = nodeBuffers(root);
	const totalRows = visits.reduce((total, visited) => total + nodeRows(visited.node), 0);

	return (node) =>
		totalBuffers === 0 ||
		nodeBuffers(node) >= totalBuffers * NODE_MIN_SHARE ||
		nodeRows(node) >= totalRows * NODE_MIN_SHARE;
}

export function nodeBuffers(node: JsonObject): number {
	return num(node, "Shared Hit Blocks") + num(node, "Shared Read Blocks");
}

function nodeRows(node: JsonObject): number {
	return num(node, "Actual Rows") * num(node, "Actual Loops");
}

export function compareFindings(a: Finding, b: Finding): number {
	return (
		b.buffers - a.buffers || compareText(a.rule, b.rule) || compareText(a.path, b.path) || compareText(a.node, b.node)
	);
}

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

export function hasStaleStats(table: TableFacts): boolean {
	if (!table.hasStats) return true;

	if (table.modifiedSinceAnalyze <= table.rows * STALE_MOD_SHARE) return false;

	const grew = table.currentPages > table.pages * (1 + STALE_MOD_SHARE);
	const shrank = table.liveRows < table.rows * (1 - STALE_MOD_SHARE);

	return grew || shrank || table.vacuumedSinceAnalyze;
}

export function isSmallData(table: Pick<TableFacts, "rows" | "pages">): boolean {
	return table.rows < SMALL_MAX_ROWS || table.pages < SMALL_MAX_PAGES;
}

const staleStats: TableRule = (table) => {
	if (!hasStaleStats(table)) return undefined;

	const sqlName = `${quoteIdentifier(table.schema)}.${quoteIdentifier(table.table)}`;

	return {
		node: table.name,
		...WITHOUT_PLAN_NODE,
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
	};
};

const smallData: TableRule = (table) => {
	if (!isSmallData(table)) return undefined;

	return {
		node: table.name,
		...WITHOUT_PLAN_NODE,
		rule: "small_data",
		numbers: { rows: table.rows, pages: table.pages },
		hint: `under ${SMALL_MAX_ROWS} rows or ${SMALL_MAX_PAGES} pages the plan is not meaningful: seed a realistic volume (--setup)`,
	};
};

const TABLE_RULES: TableRule[] = [staleStats, smallData];

export function tableFindings(tables: TableFacts[]): Finding[] {
	return tables.flatMap((table) => TABLE_RULES.map((rule) => rule(table)).filter(isFinding));
}

function isFinding(value: Finding | undefined): value is Finding {
	return value !== undefined;
}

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

export function indexOnlyScans(root: JsonObject): string[] {
	return visitPlan(root)
		.filter((visited) => str(visited.node, "Node Type") === "Index Only Scan")
		.map((visited) => str(visited.node, "Index Name"));
}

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
	const costMs = round(visited.timeMs);

	return {
		rule,
		node: visited.label,
		path: visited.path,
		costMs,
		buffers: nodeBuffers(visited.node),
		numbers: { ...numbers, ms: costMs },
		hint,
	};
}

const seqScanSelective: NodeRule = (visited) => {
	const { node } = visited;

	if (str(node, "Node Type") !== "Seq Scan") return undefined;

	const pages = nodeBuffers(node);
	const removed = num(node, "Rows Removed by Filter");
	const rows = num(node, "Actual Rows");
	const filteredShare = removed + rows === 0 ? 0 : removed / (removed + rows);

	if (pages < SEQ_SCAN_MIN_PAGES || filteredShare <= SEQ_SCAN_MIN_FILTERED_SHARE) return undefined;

	return finding(
		visited,
		"seq_scan_selective_filter",
		{ pages, rows_per_loop: rows, removed_per_loop: removed, filtered_pct: round(filteredShare * 100) },
		`seq scan reads ${pages} pages to keep ${round((1 - filteredShare) * 100)} % of rows: an index on the filter columns (${optStr(node, "Filter") ?? "?"}) should serve it`,
	);
};

const indexFilterHeavy: NodeRule = (visited) => {
	const { node } = visited;
	const type = str(node, "Node Type");

	if (type !== "Index Scan" && type !== "Index Only Scan" && type !== "Bitmap Heap Scan") return undefined;

	const removed = num(node, "Rows Removed by Filter") * num(node, "Actual Loops");
	const returned = nodeRows(node);

	if (removed < INDEX_FILTER_MIN_REMOVED || removed <= returned * INDEX_FILTER_FACTOR) return undefined;

	return finding(
		visited,
		"index_filter_removes_most_rows",
		{ removed, returned },
		`index fetches ${removed} rows the Filter (${optStr(node, "Filter") ?? "?"}) then discards: add those columns to the index so they become an Index Cond`,
	);
};

const estimateOff: NodeRule = (visited) => {
	const { node } = visited;
	const loops = num(node, "Actual Loops");

	if (loops === 0 || PASS_THROUGH_NODES.has(str(node, "Node Type"))) return undefined;

	const estimated = num(node, "Plan Rows") * loops;
	const actual = nodeRows(node);
	const ratio = Math.max(estimated, 1) / Math.max(actual, 1);

	if (ratio < ESTIMATE_ERROR_FACTOR && ratio > 1 / ESTIMATE_ERROR_FACTOR) return undefined;

	if (visited.limitCut && estimated > actual) return undefined;

	if (Math.abs(estimated - actual) < ESTIMATE_MIN_ROW_GAP) return undefined;

	const direction = ratio > 1 ? "over" : "under";

	return finding(
		visited,
		"estimate_off",
		{ estimated_rows: estimated, actual_rows: actual, factor: round(ratio > 1 ? ratio : 1 / ratio) },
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
		{ loops },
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
		{ space_kb: num(node, "Sort Space Used") },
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
		{ batches, original_batches: num(node, "Original Hash Batches"), peak_kb: num(node, "Peak Memory Usage") },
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
		{ lossy_blocks: lossy, exact_blocks: num(node, "Exact Heap Blocks") },
		"bitmap went lossy (work_mem too small for the bitmap): rows are rechecked, a more selective index or more work_mem",
	);
};

const heapFetches: NodeRule = (visited) => {
	const { node } = visited;

	if (str(node, "Node Type") !== "Index Only Scan") return undefined;

	const fetches = num(node, "Heap Fetches");
	const rows = nodeRows(node);

	if (rows === 0 || fetches / rows <= HEAP_FETCH_MAX_SHARE) return undefined;

	return finding(
		visited,
		"index_only_scan_heap_fetches",
		{ heap_fetches: fetches, rows },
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
		{ hits, misses, evictions: num(node, "Cache Evictions"), hit_pct: round((hits / lookups) * 100) },
		"memoize mostly misses: its cost is wasted, the join key is too distinct for caching",
	);
};

const cteMaterialized: NodeRule = (visited) => {
	if (str(visited.node, "Node Type") !== "CTE Scan") return undefined;

	return finding(
		visited,
		"cte_materialized",
		{},
		"CTE is materialized: predicates are not pushed into it; use NOT MATERIALIZED if it is referenced once",
	);
};

const deepOffset: NodeRule = (visited) => {
	const { node } = visited;

	if (str(node, "Node Type") !== "Limit") return undefined;

	const fetched = planChildren(node)
		.filter((child) => str(child, "Parent Relationship") === "Outer")
		.reduce((total, child) => total + nodeRows(child), 0);
	const returned = nodeRows(node);
	const skipped = fetched - returned;

	if (skipped < DEEP_OFFSET_MIN_SKIPPED) return undefined;

	return finding(
		visited,
		"deep_offset",
		{ skipped_rows: skipped, returned_rows: returned },
		`OFFSET reads ${skipped} rows to throw them away before returning ${returned}: keyset pagination (WHERE (sort_key, id) > ($last_key, $last_id) ORDER BY sort_key, id LIMIT n) reads only the page`,
	);
};

const joinFilterHeavy: NodeRule = (visited) => {
	const { node } = visited;
	const removed = num(node, "Rows Removed by Join Filter") * num(node, "Actual Loops");
	const returned = nodeRows(node);

	if (removed < JOIN_FILTER_MIN_REMOVED || removed <= returned * JOIN_FILTER_FACTOR) return undefined;

	return finding(
		visited,
		"join_filter_removes_most_rows",
		{ removed, returned },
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
		{ disk_kb: diskKb, batches: num(node, "HashAgg Batches") },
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

function queryFinding(rule: RuleId, numbers: Record<string, number>, hint: string): Finding {
	return { rule, node: "query", ...WITHOUT_PLAN_NODE, numbers, hint };
}

const jitOnShortQuery: PlanRule = ({ jitMs, executionMs }) => {
	if (jitMs === undefined || executionMs >= JIT_SHORT_QUERY_MS) return undefined;

	return queryFinding(
		"jit_on_short_query",
		{ jit_ms: round(jitMs), execution_ms: round(executionMs) },
		"JIT compiles a short query: turn jit off for this connection or pool (jit=off), do not raise thresholds",
	);
};

const planningHeavy: PlanRule = ({ planningMs, executionMs }) => {
	if (planningMs <= executionMs || planningMs < PLANNING_MIN_MS) return undefined;

	return queryFinding(
		"planning_exceeds_execution",
		{ planning_ms: round(planningMs), execution_ms: round(executionMs) },
		"planning costs more than execution: too many partitions, joins or indexes, or use a prepared statement",
	);
};

const triggersHeavy: PlanRule = ({ triggers, executionMs }) => {
	const triggerMs = triggers.reduce((total, trigger) => total + trigger.ms, 0);

	if (triggerMs <= executionMs * TRIGGER_MAX_SHARE || triggerMs < TRIGGER_MIN_MS) return undefined;

	const share = Math.min(100, round((triggerMs / Math.max(executionMs, 0.001)) * 100));

	return queryFinding(
		"trigger_time",
		{ trigger_ms: round(triggerMs), execution_ms: round(executionMs) },
		`triggers take ${share} % (${triggers.map((trigger) => trigger.name).join(", ")}): an FK check without an index on the referencing column?`,
	);
};

const warmReads: PlanRule = ({ warmSharedRead, warmSharedHit }) => {
	if (warmSharedRead <= warmSharedHit || warmSharedRead < SHARED_READ_MIN_BLOCKS) return undefined;

	return queryFinding(
		"shared_read_on_warm_runs",
		{ shared_read: warmSharedRead, shared_hit: warmSharedHit },
		"warm runs still read more blocks from disk than cache: working set larger than shared_buffers, or a scan too wide",
	);
};

const serializeHeavy: PlanRule = ({ serializeMs, executionMs }) => {
	if (serializeMs === undefined || serializeMs <= executionMs * SERIALIZE_MAX_SHARE) return undefined;

	return queryFinding(
		"serialize_heavy",
		{ serialize_ms: round(serializeMs), execution_ms: round(executionMs) },
		"sending rows costs a large share of the time: select only the used columns (wide jsonb/text), paginate",
	);
};

const PLAN_RULES: PlanRule[] = [jitOnShortQuery, planningHeavy, triggersHeavy, warmReads, serializeHeavy];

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

export function jitTime(result: JsonObject): number | undefined {
	const jit = result.JIT;

	if (!isObject(jit)) return undefined;

	const timing = jit.Timing;

	return isObject(timing) ? optNum(timing, "Total") : undefined;
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}
