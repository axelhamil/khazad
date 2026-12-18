/** A column as a tenant entry is matched against: its table and, when known, its schema. */
export interface TenantColumnRef {
	schema?: string;
	table: string;
	column: string;
}

/**
 * Whether `ref` is one of the configured tenant columns (`--tenant-column`, config `tenantColumns`).
 * Contract: an entry is `column` (any table), `table.column` or `schema.table.column`, matched exactly;
 * a `schema.table.column` entry never matches a ref without a schema.
 */
export function isTenantColumn(entries: readonly string[], ref: TenantColumnRef): boolean {
	const names = [ref.column, `${ref.table}.${ref.column}`];

	if (ref.schema !== undefined) names.push(`${ref.schema}.${ref.table}.${ref.column}`);

	return entries.some((entry) => names.includes(entry));
}

/** The column names the tenant entries name, without table or schema, deduplicated: a first filter before `isTenantColumn`. */
export function tenantColumnNames(entries: readonly string[]): string[] {
	return [...new Set(entries.map((entry) => entry.split(".").at(-1) ?? entry))];
}
