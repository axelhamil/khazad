export interface TenantTable {
	name: string;
	sqlName: string;
	keys: string[];
	columns: string[];
	ownerKeys: string[];
}

export interface TenantHit {
	line: number;
	excerpt: string;
	table: TenantTable;
}

export const TENANT_RULE = "tenant_predicate_missing";

export const OWNER_COLUMNS: readonly string[] = ["user_id"];

export const IGNORE_MARKER = /khazad-ignore\s+tenant_predicate_missing\b/;

export const JOIN_METHODS = new Set([
	"innerJoin",
	"leftJoin",
	"rightJoin",
	"fullJoin",
	"crossJoin",
	"innerJoinLateral",
	"leftJoinLateral",
	"crossJoinLateral",
]);

export const CONNECTIVES = new Set(["and", "or", "not"]);

export const OPERATORS = new Set([
	...CONNECTIVES,
	"eq",
	"ne",
	"gt",
	"gte",
	"lt",
	"lte",
	"isNull",
	"isNotNull",
	"inArray",
	"notInArray",
	"exists",
	"notExists",
	"between",
	"notBetween",
	"like",
	"notLike",
	"ilike",
	"notIlike",
	"arrayContains",
	"arrayContained",
	"arrayOverlaps",
]);

export function tenantHint(table: TenantTable): string {
	const key = table.keys[0] ?? "tenantId";

	return `${table.sqlName} carries the tenant column ${table.columns.join(", ")} and this query filters on no tenant column: add eq(${table.name}.${key}, tenantId) to its where (or a joined parent's), or mark an admin query with // khazad-ignore ${TENANT_RULE}`;
}

export function snakeCase(key: string): string {
	return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

export function mentionsColumn(text: string, columns: readonly string[]): boolean {
	return columns.some((column) => {
		const escaped = column.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

		return new RegExp(`(?:^|[^\\w])${escaped}(?:$|[^\\w])`).test(text);
	});
}
