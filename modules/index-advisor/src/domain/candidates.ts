import {
	type ColumnReference,
	columnReferences,
	type PlanColumn,
	type PlanRelation,
	planRelations,
} from "@packages/kit/plan-columns";
import { compareText, isObject, type JsonObject, optStr, strList } from "@packages/kit/values";

const TENANT_COLUMNS = ["tenant_id", "org_id", "organization_id", "account_id", "workspace_id"];

/**
 * How a plan uses a column: compared with `=` (`equality`), with `<`, `<=`, `>`, `>=` (`range`), as an
 * ORDER BY key (`sort`, `order` keeps its direction, `asc` for every other role), as a join key
 * (`join`) or a GROUP BY key (`group`). `table` is schema-qualified (`app.orders`).
 */
export interface ColumnUse {
	table: string;
	column: string;
	role: "equality" | "range" | "sort" | "join" | "group";
	tenant: boolean;
	order: "asc" | "desc";
}

/**
 * An index the table already has. `table` is schema-qualified like `ColumnUse.table`, `method` the access
 * method (`btree`, `hash`, `gin`...), `keys` the key columns in order with their direction (`column`
 * undefined for an expression; INCLUDE columns are not keys), `partial` the predicate of a partial index.
 */
export interface ExistingIndex {
	name: string;
	table: string;
	method: string;
	keys: { column: string | undefined; order: "asc" | "desc" }[];
	unique: boolean;
	partial: string | undefined;
}

/** A btree index worth measuring: key columns in order, each with its direction. */
export interface Candidate {
	table: string;
	columns: { name: string; order: "asc" | "desc" }[];
}

type Role = ColumnUse["role"];
type Column = Candidate["columns"][number];

interface RankedColumn extends Column {
	rank: number;
}

const COMPARISONS: Record<string, Role> = { "=": "equality", "<": "range", "<=": "range", ">": "range", ">=": "range" };
const CONDITION_KEYS = ["Index Cond", "Filter"];
const JOIN_KEYS = ["Hash Cond", "Merge Cond"];
const ROLE_RANK: Record<Role, number> = { equality: 1, join: 1, range: 2, sort: 3, group: 4 };
const TENANT_RANK = 0;
const DEFAULT_MAX_KEY_COLUMNS = 3;
const KEY_SUFFIX = /^(.*?)(?:\s+(ASC|DESC))?(?:\s+NULLS\s+(?:FIRST|LAST))?$/i;
const ROLE_ORDER: Role[] = ["equality", "join", "range", "sort", "group"];
const BITMAP_PARENTS = ["Bitmap Heap Scan", "BitmapAnd", "BitmapOr"];

interface ScannedNode {
	node: JsonObject;
	scanned: PlanRelation | undefined;
}

/**
 * Column uses of an EXPLAIN (FORMAT JSON, VERBOSE) result (`{ Plan }` or a bare plan node), read from
 * `Index Cond`, `Filter`, `Hash Cond`, `Merge Cond`, `Sort Key` and `Group Key`, never from the text plan.
 * A column inside a function call or an arithmetic expression is no use (a plain index cannot serve it);
 * a `Hash Cond` or `Merge Cond` column is a join key only as a direct operand of `=`, and an equality on a
 * relation the node does not scan (the outer side of a nested loop's `Index Cond`) is a join key; a
 * `Bitmap Index Scan` scans the relation of its `Bitmap Heap Scan`.
 * Deduplicated and ordered by table, column, role.
 */
export function columnUses(plan: JsonObject): ColumnUse[] {
	const root = isObject(plan.Plan) ? plan.Plan : plan;
	const nodes = scannedNodes(root, undefined);
	const relations = planRelations(
		root,
		nodes.map(({ node }) => node),
	);
	const uses = nodes.flatMap(({ node, scanned }) => nodeUses(node, scanned, relations));
	const unique = new Map(uses.map((item) => [`${item.table}.${item.column}.${item.role}.${item.order}`, item]));

	return [...unique.values()].sort(
		(a, b) =>
			compareText(a.table, b.table) ||
			compareText(a.column, b.column) ||
			ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) ||
			compareText(a.order, b.order),
	);
}

function scannedNodes(node: JsonObject, inherited: PlanRelation | undefined): ScannedNode[] {
	const scanned = scannedRelation(node) ?? inherited;
	const passed = BITMAP_PARENTS.includes(optStr(node, "Node Type") ?? "") ? scanned : undefined;
	const children = Array.isArray(node.Plans) ? node.Plans.filter(isObject) : [];

	return [{ node, scanned }, ...children.flatMap((child) => scannedNodes(child, passed))];
}

function nodeUses(
	node: JsonObject,
	scanned: PlanRelation | undefined,
	relations: Map<string, PlanRelation>,
): ColumnUse[] {
	const conditions = CONDITION_KEYS.flatMap((key) => expressionOf(node, key)).flatMap((expression) =>
		columnReferences(expression, relations).flatMap((reference) => {
			const role = conditionRole(reference, scanned);

			return role ? [columnUse(reference, role, "asc")] : [];
		}),
	);
	const joins = JOIN_KEYS.flatMap((key) => expressionOf(node, key)).flatMap((expression) =>
		columnReferences(expression, relations)
			.filter((reference) => reference.operator === "=")
			.map((reference) => columnUse(reference, "join", "asc")),
	);
	const sorts = strList(node, "Sort Key").flatMap((key) => keyUse(key, "sort", relations));
	const groups = strList(node, "Group Key").flatMap((key) => keyUse(key, "group", relations));

	return [...conditions, ...joins, ...sorts, ...groups];
}

function scannedRelation(node: JsonObject): PlanRelation | undefined {
	const name = optStr(node, "Relation Name");
	const schema = optStr(node, "Schema");

	return name && schema ? { schema, name } : undefined;
}

function conditionRole(reference: ColumnReference, scanned: PlanRelation | undefined): Role | undefined {
	const role = COMPARISONS[reference.operator ?? ""];
	const outer = scanned !== undefined && (reference.schema !== scanned.schema || reference.name !== scanned.name);

	return role === "equality" && outer ? "join" : role;
}

function expressionOf(node: JsonObject, key: string): string[] {
	const expression = optStr(node, key);

	return expression === undefined ? [] : [expression];
}

function keyUse(key: string, role: Role, relations: Map<string, PlanRelation>): ColumnUse[] {
	const [, head = "", direction] = KEY_SUFFIX.exec(key.trim()) ?? [];
	const [reference] = columnReferences(head, relations);

	if (reference?.start !== 0 || reference.end !== head.length) return [];

	return [columnUse(reference, role, direction?.toUpperCase() === "DESC" ? "desc" : "asc")];
}

function columnUse(reference: PlanColumn, role: Role, order: ColumnUse["order"]): ColumnUse {
	return {
		table: `${reference.schema}.${reference.name}`,
		column: reference.column,
		role,
		tenant: TENANT_COLUMNS.includes(reference.column),
		order,
	};
}

/**
 * Index candidates for the given uses: one per used column, then every two-column permutation of the
 * columns of a table, then per table all its columns in heuristic order cut at `maxKeyColumns` (default 3).
 * Heuristic order: a tenant column compared by equality or join first, then equality and join columns,
 * range, sort, group. A column used several ways keeps its strongest role, and `desc` when any ORDER BY
 * sorts it descending. A candidate is dropped when a non-partial btree index of the same table covers it:
 * its columns are the leading key columns of the index, and their directions all match the index or are
 * all reversed (a backward scan). Ordered by table, then column by column on
 * (heuristic rank, name), a shorter prefix first: the same uses in any order give the same list.
 */
export function generateCandidates(
	uses: ColumnUse[],
	existing: ExistingIndex[],
	options?: { maxKeyColumns?: number },
): Candidate[] {
	const maxKeyColumns = Math.max(1, options?.maxKeyColumns ?? DEFAULT_MAX_KEY_COLUMNS);
	const candidates = new Map<string, { table: string; columns: RankedColumn[] }>();

	for (const [table, columns] of columnsByTable(uses)) {
		for (const combination of combinations(columns, maxKeyColumns)) {
			candidates.set(`${table}(${combination.map((column) => column.name).join(",")})`, {
				table,
				columns: combination,
			});
		}
	}

	return [...candidates.values()]
		.filter((candidate) => !covered(candidate, existing))
		.sort(compareCandidates)
		.map(({ table, columns }) => ({ table, columns: columns.map(({ name, order }) => ({ name, order })) }));
}

function columnsByTable(uses: ColumnUse[]): Map<string, RankedColumn[]> {
	const tables = new Map<string, Map<string, RankedColumn>>();

	for (const item of uses) {
		const columns = tables.get(item.table) ?? new Map<string, RankedColumn>();
		const known = columns.get(item.column);
		const rank = rankOf(item);

		columns.set(item.column, {
			name: item.column,
			rank: Math.min(rank, known?.rank ?? rank),
			order: known?.order === "desc" || (item.role === "sort" && item.order === "desc") ? "desc" : "asc",
		});
		tables.set(item.table, columns);
	}

	return new Map([...tables].map(([table, columns]) => [table, [...columns.values()].sort(compareColumns)]));
}

function rankOf(item: ColumnUse): number {
	if (item.tenant && (item.role === "equality" || item.role === "join")) return TENANT_RANK;

	return ROLE_RANK[item.role];
}

function combinations(columns: RankedColumn[], maxKeyColumns: number): RankedColumn[][] {
	const singles = columns.map((column) => [column]);
	const pairs =
		maxKeyColumns < 2
			? []
			: columns.flatMap((first) => columns.filter((second) => second !== first).map((second) => [first, second]));

	return [...singles, ...pairs, columns.slice(0, maxKeyColumns)];
}

function covered(candidate: { table: string; columns: Column[] }, existing: ExistingIndex[]): boolean {
	return existing.some(
		(index) =>
			index.table === candidate.table &&
			index.method === "btree" &&
			index.partial === undefined &&
			leadingKeys(candidate.columns, index),
	);
}

function leadingKeys(columns: Column[], index: ExistingIndex): boolean {
	const keys = index.keys.slice(0, columns.length);
	const named = keys.length === columns.length && keys.every((key, position) => key.column === columns[position]?.name);
	const forward = keys.every((key, position) => key.order === columns[position]?.order);
	const backward = keys.every((key, position) => key.order !== columns[position]?.order);

	return named && (forward || backward);
}

function compareColumns(a: RankedColumn, b: RankedColumn): number {
	return a.rank - b.rank || compareText(a.name, b.name);
}

function compareCandidates(
	a: { table: string; columns: RankedColumn[] },
	b: { table: string; columns: RankedColumn[] },
): number {
	const byTable = compareText(a.table, b.table);

	if (byTable !== 0) return byTable;

	for (const [position, column] of a.columns.entries()) {
		const other = b.columns[position];

		if (!other) return 1;

		const byColumn = compareColumns(column, other);

		if (byColumn !== 0) return byColumn;
	}

	return a.columns.length - b.columns.length;
}
