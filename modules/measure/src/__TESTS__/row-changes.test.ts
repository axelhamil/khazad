import { describe, expect, test } from "bun:test";
import {
	type ChangedRows,
	captureGap,
	maskedComparison,
	quickComparison,
	type VaryingRuns,
	varyingColumns,
} from "../domain/row-changes.ts";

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
