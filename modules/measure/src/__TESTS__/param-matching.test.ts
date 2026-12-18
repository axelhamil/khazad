import { describe, expect, test } from "bun:test";
import { matchParams, pickStatisticValues } from "../domain/param-matching.ts";

describe("matchParams", () => {
	test("maps each $n to the column it is compared with, through comparisons, IN and = ANY", () => {
		const { matches } = matchParams(
			"SELECT id FROM orders o WHERE o.status = $1 AND total >= $2 AND kind IN ($3, $4) AND customer_id = ANY($5)",
		);

		expect(matches.map(({ param, column, operator, shape }) => [param, column, operator, shape])).toEqual([
			[1, { qualifier: "o", column: "status" }, "=", "scalar"],
			[2, { column: "total" }, ">=", "scalar"],
			[3, { column: "kind" }, "IN", "scalar"],
			[4, { column: "kind" }, "IN", "scalar"],
			[5, { column: "customer_id" }, "= ANY", "array"],
		]);
	});

	test("a param compared with no column is absent", () => {
		expect(matchParams("SELECT $1::int + 1").matches).toEqual([]);
	});

	test("resolves aliases and schemas, folds unquoted names and keeps quoted ones as written", () => {
		const { tables } = matchParams('SELECT 1 FROM shop."Orders" AS o JOIN Customers c ON c.id = o.customer_id');

		expect(tables.get("o")).toEqual({ schema: "shop", name: "Orders" });
		expect(tables.get("Orders")).toEqual({ schema: "shop", name: "Orders" });
		expect(tables.get("c")).toEqual({ name: "customers" });
	});
});

describe("pickStatisticValues", () => {
	test("an empty string is a most common value like any other", () => {
		expect(pickStatisticValues(["", "a", "b"], [])).toEqual({
			hot: { text: "", rule: "most_common_vals[1]" },
			cold: { text: "b", rule: "most_common_vals[3] (last)" },
		});
	});

	test("without most common values, hot is the median histogram bound and cold the first one", () => {
		expect(pickStatisticValues([], ["", "m", "z"])).toEqual({
			hot: { text: "m", rule: "histogram_bounds[2] (median bound)" },
			cold: { text: "", rule: "histogram_bounds[1]" },
		});
	});

	test("neither most common values nor histogram bounds gives nothing", () => {
		expect(pickStatisticValues([], [])).toBeUndefined();
	});
});
