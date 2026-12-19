import { describe, expect, test } from "bun:test";
import {
	CAPTURE_MAX_ROWS,
	type ChangedRows,
	captureGap,
	captureRefusal,
	maskedComparison,
	quickComparison,
	type VaryingRuns,
	varyingColumns,
} from "../domain/row-changes.ts";
import { unseenWrites } from "../domain/write-effects.ts";

const orders = (digest: string, rows = 2): ChangedRows[] => [
	{ relation: "public.orders", side: "added", rows, digest },
	{ relation: "public.orders", side: "removed", rows, digest: "old" },
];
const columns = (id: string, status: string, oldId = "7"): VaryingRuns[number] => ({
	rows: orders(`${id}${status}`),
	columns: [
		{ relation: "public.orders", side: "added", column: "id", digest: id },
		{ relation: "public.orders", side: "added", column: "status", digest: status },
		{ relation: "public.orders", side: "removed", column: "id", digest: oldId },
	],
});

describe("quickComparison", () => {
	test("two equal baseline runs and an equal candidate prove the same changes", () => {
		expect(quickComparison([orders("a"), orders("a")], orders("a"))?.status).toBe("pass");
	});

	test("a difference, in the baseline or in the candidate, needs the column runs", () => {
		expect(quickComparison([orders("a"), orders("a")], orders("b"))).toBeUndefined();
		expect(quickComparison([orders("a"), orders("b")], orders("a"))).toBeUndefined();
	});

	test("no changed row on either side passes and says it proves nothing", () => {
		const nothing = quickComparison([[], []], []);

		expect(nothing?.status).toBe("pass");
		expect(nothing?.changedNothing).toBe(true);
	});
});

describe("returned rows", () => {
	const returned = (digest: string): ChangedRows[] => [{ relation: "RETURNING", side: "added", rows: 20, digest }];

	test("a row returned is no changed row: a count of 0 rows deleted proves nothing", () => {
		const quick = quickComparison([returned("a"), returned("a")], returned("a"));
		const masked = maskedComparison({ before: { columns: {} }, after: { columns: {} } }, returned("a"), returned("a"));

		expect(quick).toMatchObject({ status: "pass", changedNothing: true });
		expect(masked).toMatchObject({ status: "pass", changedNothing: true });
	});

	test("the numbers count the rows of the tables, not the rows returned", () => {
		const updated = [...returned("a"), ...orders("a", 20)];

		expect(quickComparison([updated, updated], updated)).toMatchObject({
			changedNothing: false,
			numbers: { removed_rows_before: 20, added_rows_before: 20, removed_rows_after: 20, added_rows_after: 20 },
		});
	});
});

describe("captureRefusal", () => {
	const updated = (count: number) => [
		{ table: "public.orders", inserted: 0, updated: count, deleted: 0, hotUpdated: 0 },
		{ table: "public.logs", inserted: 1, updated: 0, deleted: 0, hotUpdated: 0 },
	];

	test("past the limit the rows are not captured, and the reason gives both numbers", () => {
		expect(captureRefusal([{ changes: updated(CAPTURE_MAX_ROWS - 1), returned: 0 }])).toBeUndefined();

		const refused = captureRefusal([
			{ changes: updated(1), returned: 0 },
			{ changes: updated(CAPTURE_MAX_ROWS), returned: 0 },
		]);

		expect(refused).toContain(String(CAPTURE_MAX_ROWS + 1));
		expect(refused).toContain(`over the limit of ${CAPTURE_MAX_ROWS}`);
	});

	test("the returned rows count too: they cross the connection", () => {
		expect(captureRefusal([{ changes: [], returned: CAPTURE_MAX_ROWS + 1 }])).toBeDefined();
	});
});

describe("unseenWrites", () => {
	const lock = (relation: string, storage: number, capturable = true) => ({ relation, storage, capturable });

	test("a table locked whole by a setup is no write, one the statement truncates is", () => {
		const altered = lock("public.orders", 1);

		expect(unseenWrites([altered], [altered])).toEqual([]);
		expect(unseenWrites([altered], [lock("public.orders", 2)])).toEqual(["public.orders"]);
		expect(unseenWrites([], [altered])).toEqual(["public.orders"]);
	});

	test("a foreign table is never captured, even when its lock dates from the PREPARE", () => {
		const foreign = lock("public.far", 0, false);

		expect(unseenWrites([foreign], [foreign])).toEqual(["public.far"]);
	});
});

describe("varyingColumns", () => {
	test("a column whose added values differ between two runs varies, the others do not", () => {
		const found = varyingColumns([columns("1", "done"), columns("2", "done")]);

		expect(found).toEqual({ columns: { "public.orders": ["id"] } });
	});

	test("rows removed that differ, or another number of rows, are not the same rows", () => {
		const otherRows = varyingColumns([columns("1", "done", "7"), columns("1", "done", "8")]);
		const otherCount = varyingColumns([columns("1", "done"), { ...columns("1", "done"), rows: orders("x", 3) }]);

		expect(otherRows).toEqual({ unstable: ["public.orders"] });
		expect(otherCount).toEqual({ unstable: ["public.orders"] });
	});
});

describe("maskedComparison", () => {
	const masks = { "public.orders": ["id"] };

	test("the same rows but for columns that vary on both sides pass, the columns named", () => {
		const compared = maskedComparison(
			{ before: { columns: masks }, after: { columns: masks } },
			orders("m"),
			orders("m"),
		);

		expect(compared.status).toBe("pass");
		expect(compared.excluded).toEqual(["public.orders.id"]);
		expect(compared.reason).toContain("public.orders.id");
	});

	test("other content on a stable column fails and names the table", () => {
		const compared = maskedComparison({ before: { columns: {} }, after: { columns: {} } }, orders("a"), orders("b"));

		expect(compared.status).toBe("fail");
		expect(compared.reason).toContain("public.orders");
	});

	test("a column that varies on one side only proves nothing: inconclusive, never a pass", () => {
		const dropped = maskedComparison({ before: { columns: masks }, after: { columns: {} } }, orders("m"), orders("m"));

		expect(dropped.status).toBe("inconclusive");
		expect(dropped.reason).toContain("public.orders.id");
	});

	test("a baseline that changes other rows from run to run is inconclusive", () => {
		const unstable = maskedComparison(
			{ before: { unstable: ["public.orders"] }, after: { columns: {} } },
			orders("a"),
			orders("a"),
		);

		expect(unstable.status).toBe("inconclusive");
	});
});

describe("captureGap", () => {
	const changes = [{ table: "public.orders", inserted: 1, updated: 2, deleted: 3, hotUpdated: 0 }];

	test("captures equal to the server's counters leave no gap", () => {
		expect(captureGap(changes, [{ table: "public.orders", added: 3, removed: 5 }])).toBeUndefined();
	});

	test("a changed table without its captures is named", () => {
		expect(captureGap(changes, [])).toContain("public.orders");
		expect(captureGap(changes, [{ table: "public.orders", added: 3, removed: 4 }])).toContain("public.orders");
	});
});
