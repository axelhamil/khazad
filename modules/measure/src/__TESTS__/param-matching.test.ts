import { describe, expect, test } from "bun:test";
import { literalValue, matchParams, pickStatisticValues } from "../domain/param-matching.ts";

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

	test("finds each $n that sizes a LIMIT, OFFSET or FETCH clause, never one compared with a column", () => {
		const { clauses } = matchParams(
			"SELECT id FROM t WHERE a = $1 LIMIT $2 OFFSET $3 UNION ALL (SELECT id FROM u OFFSET $4 ROWS FETCH FIRST $5 ROWS ONLY)",
		);

		expect([...clauses]).toEqual([
			[2, "LIMIT"],
			[3, "OFFSET"],
			[4, "OFFSET"],
			[5, "LIMIT"],
		]);
	});
});

describe("literalValue", () => {
	test("a LIMIT gets a page of 10 rows and an OFFSET the first page, whatever their type", () => {
		expect(literalValue("LIMIT", "bigint")?.text).toBe("10");
		expect(literalValue("OFFSET", "bigint")?.text).toBe("0");
	});

	test("a literal pg_stat_statements hid takes Drizzle's: true for a boolean, [] for json and jsonb", () => {
		expect(literalValue(undefined, "boolean")?.text).toBe("true");
		expect(literalValue(undefined, "json")?.text).toBe("[]");
		expect(literalValue(undefined, "jsonb")?.text).toBe("[]");
	});

	test("any other literal has no value to guess", () => {
		expect(literalValue(undefined, "integer")).toBeUndefined();
		expect(literalValue(undefined, "text")).toBeUndefined();
	});
});

describe("pickStatisticValues", () => {
	test("an empty string is a most common value like any other", () => {
		expect(pickStatisticValues(["", "a", "b"], [])).toEqual({
			hot: { text: "", rule: "most_common_vals[1]" },
			cold: { text: "b", rule: "most_common_vals[3] (last)" },
		});
	});

	test("next to most common values, the median histogram bound is a rare value: it is none of them", () => {
		expect(pickStatisticValues(["a", "b"], ["m", "n", "z"])?.rare).toEqual({
			text: "n",
			rule: "histogram_bounds[2] (median bound, none of most_common_vals)",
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
