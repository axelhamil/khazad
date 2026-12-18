import {
	type ColumnReference,
	columnReferences,
	type PlanColumn,
	type PlanRelation,
	planChildren,
	planRelations,
} from "@packages/kit/plan-columns";
import { compareText, isObject, type JsonObject, optStr, strList } from "@packages/kit/values";

const TENANT_COLUMNS = ["tenant_id", "org_id", "organization_id", "account_id", "workspace_id"];

export interface ColumnUse {
	table: string;
	column: string;
	role: "equality" | "range" | "sort" | "join" | "group";
	tenant: boolean;
	order: "asc" | "desc";
	sortPosition?: number;
	limited?: boolean;
}

export interface ExistingIndex {
	name: string;
	table: string;
	method: string;
	keys: { column: string | undefined; order: "asc" | "desc" }[];
	unique: boolean;
	partial: string | undefined;
}

export interface Candidate {
	table: string;
	columns: { name: string; order: "asc" | "desc" }[];
}

type Role = ColumnUse["role"];
type Column = Candidate["columns"][number];

interface RankedColumn extends Column {
	rank: number;
	sortFirstRank: number;
	sortPosition: number;
}

const COMPARISONS: Record<string, Role> = { "=": "equality", "<": "range", "<=": "range", ">": "range", ">=": "range" };
const CONDITION_KEYS = ["Index Cond", "Filter"];
const JOIN_KEYS = ["Hash Cond", "Merge Cond"];
const ROLE_RANK: Record<Role, number> = { equality: 1, join: 1, range: 2, sort: 3, group: 4 };
const SORT_FIRST_ROLE_RANK: Record<Role, number> = { ...ROLE_RANK, sort: 2, range: 3 };
const TENANT_RANK = 0;
const KEY_SUFFIX = /^(.*?)(?:\s+(ASC|DESC))?(?:\s+NULLS\s+(?:FIRST|LAST))?$/i;
const ROLE_ORDER: Role[] = ["equality", "join", "range", "sort", "group"];
const BITMAP_PARENTS = ["Bitmap Heap Scan", "BitmapAnd", "BitmapOr"];

interface ScannedNode {
	node: JsonObject;
	scanned: PlanRelation | undefined;
	limited: boolean;
}

export function columnUses(plan: JsonObject): ColumnUse[] {
	const root = isObject(plan.Plan) ? plan.Plan : plan;
	const nodes = scannedNodes(root, undefined, false);
	const relations = planRelations(
		root,
		nodes.map(({ node }) => node),
	);
	const uses = nodes.flatMap((scannedNode) => nodeUses(scannedNode, relations));
	const unique = new Map(uses.map((item) => [`${item.table}.${item.column}.${item.role}.${item.order}`, item]));

	return [...unique.values()].sort(
		(a, b) =>
			compareText(a.table, b.table) ||
			compareText(a.column, b.column) ||
			ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) ||
			compareText(a.order, b.order),
	);
}

function scannedNodes(node: JsonObject, inherited: PlanRelation | undefined, underLimit: boolean): ScannedNode[] {
	const scanned = scannedRelation(node) ?? inherited;
	const limited = underLimit || optStr(node, "Node Type") === "Limit";
	const passed = BITMAP_PARENTS.includes(optStr(node, "Node Type") ?? "") ? scanned : undefined;

	return [{ node, scanned, limited }, ...planChildren(node).flatMap((child) => scannedNodes(child, passed, limited))];
}

function nodeUses({ node, scanned, limited }: ScannedNode, relations: Map<string, PlanRelation>): ColumnUse[] {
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
	const sorts = strList(node, "Sort Key").flatMap((key, sortPosition) =>
		keyUse(key, "sort", relations).map((item) => ({ ...item, sortPosition, limited })),
	);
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

export function generateCandidates(uses: ColumnUse[], existing: ExistingIndex[], maxKeyColumns: number): Candidate[] {
	const candidates = new Map<string, { table: string; columns: RankedColumn[] }>();

	for (const [table, columns] of columnsByTable(uses)) {
		for (const combination of combinations(columns, maxKeyColumns)) {
			candidates.set(candidateKey({ table, columns: combination }), { table, columns: combination });
		}
	}

	return [...candidates.values()]
		.filter((candidate) => !covered(candidate, existing))
		.sort(compareCandidates)
		.map(({ table, columns }) => ({ table, columns: columns.map(({ name, order }) => ({ name, order })) }));
}

export function orderWithoutScreening(candidates: Candidate[], uses: ColumnUse[], maxKeyColumns: number): Candidate[] {
	const undecided = undecidedOrders(uses, maxKeyColumns);
	const first = candidates.filter((candidate) => undecided.has(candidateKey(candidate)));

	if (first.length === 0) return candidates;

	const others = candidates
		.filter((candidate) => !undecided.has(candidateKey(candidate)))
		.toSorted((a, b) => b.columns.length - a.columns.length);

	return [...first, ...others];
}

function undecidedOrders(uses: ColumnUse[], maxKeyColumns: number): Set<string> {
	const keys = [...columnsByTable(uses)]
		.filter(([table]) => readsFirstRowsOfRange(uses.filter((item) => item.table === table)))
		.map(([table, columns]) =>
			[rangeFirst(columns, maxKeyColumns), sortFirst(columns, maxKeyColumns)].map((ordered) =>
				candidateKey({ table, columns: ordered }),
			),
		)
		.filter(([byRange, bySort]) => byRange !== bySort);

	return new Set(keys.flat());
}

function readsFirstRowsOfRange(uses: ColumnUse[]): boolean {
	const roles = uses.map((item) => item.role);

	return roles.includes("equality") && roles.includes("range") && uses.some((item) => item.limited);
}

function candidateKey({ table, columns }: Candidate): string {
	return `${table}(${columns.map((column) => column.name).join(",")})`;
}

export function foreignKeyCandidates(
	keys: { table: string; columns: string[] }[],
	existing: ExistingIndex[],
	maxKeyColumns: number,
): Candidate[] {
	const unique = new Map(keys.map((key) => [`${key.table}(${key.columns.join(",")})`, key]));

	return [...unique.values()]
		.filter(({ columns }) => columns.length <= maxKeyColumns)
		.map(({ table, columns }) => ({ table, columns: columns.map((name): Column => ({ name, order: "asc" })) }))
		.filter((candidate) => !covered(candidate, existing));
}

function columnsByTable(uses: ColumnUse[]): Map<string, RankedColumn[]> {
	const tables = new Map<string, Map<string, RankedColumn>>();

	for (const item of uses) {
		const columns = tables.get(item.table) ?? new Map<string, RankedColumn>();
		const known = columns.get(item.column);
		const rank = rankOf(item, ROLE_RANK);
		const sortFirstRank = rankOf(item, SORT_FIRST_ROLE_RANK);
		const sortPosition = item.sortPosition ?? 0;

		columns.set(item.column, {
			name: item.column,
			rank: Math.min(rank, known?.rank ?? rank),
			sortFirstRank: Math.min(sortFirstRank, known?.sortFirstRank ?? sortFirstRank),
			sortPosition: Math.max(sortPosition, known?.sortPosition ?? sortPosition),
			order: known?.order === "desc" || (item.role === "sort" && item.order === "desc") ? "desc" : "asc",
		});
		tables.set(item.table, columns);
	}

	return new Map([...tables].map(([table, columns]) => [table, [...columns.values()].sort(compareColumns)]));
}

function rankOf(item: ColumnUse, roleRank: Record<Role, number>): number {
	if (item.tenant && (item.role === "equality" || item.role === "join")) return TENANT_RANK;

	return roleRank[item.role];
}

function combinations(columns: RankedColumn[], maxKeyColumns: number): RankedColumn[][] {
	const singles = columns.map((column) => [column]);
	const pairs =
		maxKeyColumns < 2
			? []
			: columns.flatMap((first) => columns.filter((second) => second !== first).map((second) => [first, second]));

	return [...singles, ...pairs, rangeFirst(columns, maxKeyColumns), sortFirst(columns, maxKeyColumns)];
}

function rangeFirst(columns: RankedColumn[], maxKeyColumns: number): RankedColumn[] {
	return columns.slice(0, maxKeyColumns);
}

function sortFirst(columns: RankedColumn[], maxKeyColumns: number): RankedColumn[] {
	return columns.toSorted(compareSortFirst).slice(0, maxKeyColumns);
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

function compareSortFirst(a: RankedColumn, b: RankedColumn): number {
	return a.sortFirstRank - b.sortFirstRank || a.sortPosition - b.sortPosition || compareText(a.name, b.name);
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
