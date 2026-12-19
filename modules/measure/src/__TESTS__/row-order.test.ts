import { describe, expect, test } from "bun:test";
import { type OrderRun, orderGap, orderingOf, provedOrder } from "../domain/row-order.ts";

const keysOf = (sql: string) => orderingOf(sql)?.keys;

describe("orderingOf", () => {
	test("reads the keys of the outermost ORDER BY, without direction nor nulls", () => {
		expect(keysOf('SELECT a, b FROM t ORDER BY 12, "B" DESC NULLS LAST, lower(a, 1) ASC, t.c::int LIMIT 5')).toEqual([
			"12",
			'"B"',
			"lower(a, 1)",
			"t.c::int",
		]);
		expect(keysOf("SELECT a FROM t ORDER BY a OFFSET 3 ROWS FETCH NEXT 2 ROWS ONLY")).toEqual(["a"]);
		expect(keysOf("SELECT a FROM t ORDER BY a FOR UPDATE")).toEqual(["a"]);
	});

	test("an ORDER BY of a window, an aggregate, a CTE or a subquery orders no result", () => {
		expect(orderingOf("SELECT row_number() OVER (ORDER BY a), string_agg(b, ',' ORDER BY b) FROM t")).toBeUndefined();
		expect(orderingOf("WITH s AS (SELECT a FROM t ORDER BY a) SELECT a FROM s")).toBeUndefined();
		expect(orderingOf("SELECT a FROM (SELECT a FROM t ORDER BY a) s")).toBeUndefined();
	});

	test("the hidden keys go at the end of the select list, whatever FROM means before it", () => {
		const inserted = (sql: string) => {
			const at = orderingOf(sql)?.listEnd ?? -1;

			return at < 0 ? undefined : `${sql.slice(0, at)}|`;
		};

		expect(inserted("SELECT a IS DISTINCT FROM b, extract(year FROM c) FROM t ORDER BY d")).toBe(
			"SELECT a IS DISTINCT FROM b, extract(year FROM c)|",
		);
		expect(inserted("WITH s AS (SELECT 1) SELECT a AS from FROM s ORDER BY a")).toBe(
			"WITH s AS (SELECT 1) SELECT a AS from|",
		);
		expect(inserted("SELECT a FROM t UNION SELECT b FROM u ORDER BY 1")).toBeUndefined();
	});

	test("a whole query in parentheses, or an ORDER BY USING, is read as an order khazad cannot follow", () => {
		expect(orderingOf("(SELECT a FROM t ORDER BY a) LIMIT 3")).toMatchObject({ keys: undefined });
		expect(orderingOf("SELECT a FROM t ORDER BY a USING >")).toMatchObject({ keys: undefined });
	});
});

describe("orderGap", () => {
	const reads = (before: string, after: string) => orderGap(before, after, false);

	test("a candidate without an ORDER BY of its own proves no order, a baseline without one asks for none", () => {
		expect(reads("SELECT a FROM t ORDER BY a", "SELECT a FROM t")).toContain("ORDER BY");
		expect(reads("SELECT a FROM t", "SELECT a FROM t ORDER BY a")).toBeUndefined();
		expect(reads("SELECT a FROM t ORDER BY a", "SELECT a FROM t ORDER BY b")).toBeUndefined();
	});

	test("the rows a write returns are not replayed: only the same clause is the same order", () => {
		const write = (clause: string) => `WITH d AS (DELETE FROM t RETURNING a) SELECT a FROM d ${clause}`;

		expect(orderGap(write("ORDER BY a"), write("order  by A"), true)).toBeUndefined();
		expect(orderGap(write("ORDER BY a"), write("ORDER BY a DESC"), true)).toContain("ORDER BY");
	});
});

describe("provedOrder", () => {
	const run = (starts: number[], ordered = "o", rows = "r"): OrderRun => ({ starts, ordered, rows });
	const proved = (first: OrderRun, candidate: OrderRun, { again = first, sameClause = false } = {}) =>
		provedOrder({ first, again, candidate, sameClause }).status;

	test("the same rows in each group of ties pass, another place fails", () => {
		expect(proved(run([1, 5]), run([1, 5]))).toBe("pass");
		expect(proved(run([1, 5]), run([1, 3, 5, 6]))).toBe("pass");
		expect(proved(run([1, 5]), run([1, 5], "other"))).toBe("fail");
	});

	test("a candidate that ties rows the baseline orders has the right order by chance only", () => {
		expect(proved(run([1, 5, 9]), run([1, 9]))).toBe("inconclusive");
	});

	test("a baseline that changes from run to run, or other rows at a LIMIT, proves nothing", () => {
		expect(proved(run([1, 5]), run([1, 5]), { again: run([1, 5], "other") })).toBe("inconclusive");
		expect(proved(run([1, 5]), run([1, 5], "o", "others"))).toBe("inconclusive");
	});

	test("rows all tied say nothing about another clause, and are enough for the same one", () => {
		expect(proved(run([1]), run([1]))).toBe("nothing");
		expect(proved(run([1]), run([1]), { sameClause: true })).toBe("pass");
	});
});
