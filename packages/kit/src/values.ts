/**
 * Narrowing helpers for values coming from the driver or from EXPLAIN JSON, which are untyped.
 * They never throw: a missing or malformed value becomes the documented fallback.
 */

export type JsonObject = Record<string, unknown>;

/** True for a plain object (not null, not an array). */
export function isObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Number from a number or numeric string (int8 and numeric arrive as strings), else 0. */
export function num(source: JsonObject, key: string): number {
	return optNum(source, key) ?? 0;
}

/** Number from a number or numeric string, undefined when absent or not numeric. */
export function optNum(source: JsonObject, key: string): number | undefined {
	const value = source[key];

	if (typeof value === "number") return value;

	if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) return Number(value);

	return undefined;
}

/** String value, "" when absent; numbers and booleans are stringified. */
export function str(source: JsonObject, key: string): string {
	return optStr(source, key) ?? "";
}

/** String value, undefined when absent or null. */
export function optStr(source: JsonObject, key: string): string | undefined {
	const value = source[key];

	if (typeof value === "string") return value;

	if (typeof value === "number" || typeof value === "boolean") return String(value);

	return undefined;
}

/** Boolean value, also accepting the "t"/"true" strings some catalogs return. */
export function bool(source: JsonObject, key: string): boolean {
	const value = source[key];

	return value === true || value === "t" || value === "true";
}

/** Array of strings from a text[] value, [] otherwise. */
export function strList(source: JsonObject, key: string): string[] {
	const value = source[key];

	if (!Array.isArray(value)) return [];

	return value.map((item) => (item === null ? "NULL" : String(item)));
}

/** Array of numbers from a numeric array value, [] otherwise. */
export function numList(source: JsonObject, key: string): number[] {
	const value = source[key];

	if (!Array.isArray(value)) return [];

	return value.map((item) => Number(item));
}

/** Median of a non-empty list, 0 for an empty one. */
export function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);

	if (sorted.length === 0) return 0;

	if (sorted.length % 2 === 1) return sorted[middle] ?? 0;

	return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** Code-unit order of two strings, independent of the locale, for sorts that must be identical everywhere. */
export function compareText(a: string, b: string): number {
	if (a === b) return 0;

	return a < b ? -1 : 1;
}
