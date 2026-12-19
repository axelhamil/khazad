import { compareText } from "@packages/kit/values";
import { changedRows, type TableChanges } from "./write-effects.ts";

export interface ChangedRows {
	relation: string;
	side: "added" | "removed";
	rows: number;
	digest: string;
}

export interface ChangedColumn {
	relation: string;
	side: "added" | "removed";
	column: string;
	digest: string;
}

export interface ColumnRun {
	rows: ChangedRows[];
	columns: ChangedColumn[];
}

export type VaryingRuns = [ColumnRun, ColumnRun];

export type ColumnMasks = Record<string, string[]>;

export type Varying = { columns: ColumnMasks } | { unstable: string[] };

export interface RowChanges {
	status: "pass" | "fail" | "inconclusive";
	reason: string;
	excluded: string[];
	changedNothing: boolean;
	numbers: Record<string, number>;
}

export interface RowProof {
	changes: RowChanges;
	rewrite: boolean;
}

export interface CapturedCounts {
	table: string;
	added: number;
	removed: number;
}

export const RETURNED = "RETURNING";
export const CAPTURE_MAX_ROWS = 100_000;

export interface ProofScope {
	changes: TableChanges[];
	returned: number;
}

const SAME = "the same rows change to the same content, in every table a cascade or a trigger reaches";
const NOTHING = "no row content changes on either side";

export function quickComparison(
	[first, second]: [ChangedRows[], ChangedRows[]],
	after: ChangedRows[],
): RowChanges | undefined {
	if (differing(first, second).length > 0 || differing(first, after).length > 0) return undefined;

	const changedNothing = inTables(first).length === 0;

	return {
		status: "pass",
		reason: changedNothing ? NOTHING : SAME,
		excluded: [],
		changedNothing,
		numbers: numbersOf(first, after),
	};
}

export function varyingColumns([first, second]: VaryingRuns): Varying {
	const otherCounts = differing(first.rows.map(countOnly), second.rows.map(countOnly));
	const varying = first.columns.filter((column) => digestIn(second.columns, column) !== column.digest);
	const otherRows = varying.filter(({ side }) => side === "removed").map(({ relation }) => relation);
	const unstable = sortedUnique([...otherCounts, ...otherRows]);

	if (unstable.length > 0) return { unstable };

	const columns: ColumnMasks = {};

	for (const { relation, column } of varying) columns[relation] = sortedUnique([...(columns[relation] ?? []), column]);

	return { columns };
}

export function maskedComparison(
	varying: { before: Varying; after: Varying },
	before: ChangedRows[],
	after: ChangedRows[],
): RowChanges {
	const changedNothing = inTables([...before, ...after]).length === 0;
	const result = { excluded: [], changedNothing, numbers: numbersOf(before, after) };
	const unstable = unstableSide(varying);

	if (unstable) return { ...result, status: "inconclusive", reason: unstable };

	const varyingBefore = maskedNames(varying.before);
	const varyingAfter = maskedNames(varying.after);
	const oneSided = [...without(varyingBefore, varyingAfter), ...without(varyingAfter, varyingBefore)];

	if (oneSided.length > 0)
		return {
			...result,
			status: "inconclusive",
			reason: `${oneSided.join(", ")} varies between two runs of one side only: its values cannot be compared`,
		};

	const others = differing(before, after);

	if (others.length > 0)
		return {
			...result,
			excluded: varyingBefore,
			status: "fail",
			reason: `the candidate changes other rows, or to other content, in ${others.join(", ")}`,
		};

	return { ...result, excluded: varyingBefore, status: "pass", reason: `${SAME}${excludedText(varyingBefore)}` };
}

export function notCompared(reason: string): RowChanges {
	return { status: "inconclusive", reason, excluded: [], changedNothing: false, numbers: {} };
}

export function unprovedReason({ changes, rewrite }: RowProof): string | undefined {
	if (!rewrite) return undefined;

	if (changes.status === "inconclusive") return `not proved: ${changes.reason}`;

	return changes.changedNothing ? `not proved: ${NOTHING}, pass --params that match rows` : undefined;
}

export function captureRefusal(sides: ProofScope[]): string | undefined {
	const largest = Math.max(
		...sides.map(({ changes, returned }) => changes.reduce((total, change) => total + changedRows(change), returned)),
	);

	return largest > CAPTURE_MAX_ROWS
		? `${largest} rows changed or returned, over the limit of ${CAPTURE_MAX_ROWS} khazad compares: narrow the write to fewer rows`
		: undefined;
}

export function unseenReason(relations: string[]): string {
	return `the statement truncates, alters, locks or writes ${relations.join(", ")} in a way neither a trigger nor a counter shows`;
}

export function captureGap(changes: TableChanges[], captured: CapturedCounts[]): string | undefined {
	const counted = changes.map(({ table, inserted, updated, deleted }) => ({
		table,
		added: inserted + updated,
		removed: updated + deleted,
	}));
	const tables = sortedUnique([...counted, ...captured].map(({ table }) => table));
	const missed = tables.filter((table) => {
		const expected = counted.find((item) => item.table === table);
		const seen = captured.find((item) => item.table === table);

		return expected?.added !== seen?.added || expected?.removed !== seen?.removed;
	});

	return missed.length === 0
		? undefined
		: `the server counts other changed rows than the triggers captured in ${missed.join(", ")} (inheritance child, triggers off, or a table reached in this run only)`;
}

function unstableSide({ before, after }: { before: Varying; after: Varying }): string | undefined {
	if ("unstable" in before)
		return `the baseline does not change the same rows from one run to the next in ${before.unstable.join(", ")}: order or filter it on stable values`;

	if ("unstable" in after)
		return `the candidate does not change the same rows from one run to the next in ${after.unstable.join(", ")}`;

	return undefined;
}

function differing(a: ChangedRows[], b: ChangedRows[]): string[] {
	const keyed = (rows: ChangedRows[]) =>
		new Map(rows.map((row) => [`${row.relation} ${row.side}`, `${row.rows} ${row.digest}`]));
	const left = keyed(a);
	const right = keyed(b);

	return sortedUnique(
		[...a, ...b]
			.filter(({ relation, side }) => left.get(`${relation} ${side}`) !== right.get(`${relation} ${side}`))
			.map(({ relation }) => relation),
	);
}

function countOnly(row: ChangedRows): ChangedRows {
	return { ...row, digest: "" };
}

function digestIn(columns: ChangedColumn[], { relation, side, column }: ChangedColumn): string | undefined {
	return columns.find((item) => item.relation === relation && item.side === side && item.column === column)?.digest;
}

function maskedNames(varying: Varying): string[] {
	if ("unstable" in varying) return [];

	return Object.entries(varying.columns)
		.flatMap(([relation, columns]) => columns.map((column) => `${relation}.${column}`))
		.sort(compareText);
}

function excludedText(columns: string[]): string {
	return columns.length === 0 ? "" : `; not compared, they vary on every run of both sides: ${columns.join(", ")}`;
}

function inTables(rows: ChangedRows[]): ChangedRows[] {
	return rows.filter(({ relation }) => relation !== RETURNED);
}

function numbersOf(before: ChangedRows[], after: ChangedRows[]): Record<string, number> {
	const total = (rows: ChangedRows[], side: ChangedRows["side"]) =>
		inTables(rows)
			.filter((row) => row.side === side)
			.reduce((sum, row) => sum + row.rows, 0);

	return {
		removed_rows_before: total(before, "removed"),
		added_rows_before: total(before, "added"),
		removed_rows_after: total(after, "removed"),
		added_rows_after: total(after, "added"),
	};
}

function without(names: string[], others: string[]): string[] {
	return names.filter((name) => !others.includes(name));
}

function sortedUnique(names: string[]): string[] {
	return [...new Set(names)].sort(compareText);
}
