import { describe, expect, test } from "bun:test";
import { indexAtDepthZero, keywordAt, nestingDepths, parenGroup, splitTopLevel } from "../sql-cursor.ts";
import { tokenize } from "../sql-text.ts";

const textsOf = (sql: string, ranges: { start: number; end: number }[]) => {
	const tokens = tokenize(sql);

	return ranges.map(({ start, end }) =>
		tokens
			.slice(start, end)
			.map(({ text }) => text)
			.join(" "),
	);
};

describe("sql cursor", () => {
	test("a comma inside parentheses or brackets separates nothing", () => {
		const sql = "ARRAY[1, 2], f(a, b[1]), $$x, y$$, c";

		expect(textsOf(sql, splitTopLevel(tokenize(sql)))).toEqual([
			"ARRAY [ 1 , 2 ]",
			"f ( a , b [ 1 ] )",
			"$$x, y$$",
			"c",
		]);
	});

	test("a group ends at its own parenthesis, undefined when it never closes", () => {
		const sql = "f((a), ARRAY[(b)]) c";

		expect(textsOf(sql, [parenGroup(tokenize(sql), 1) ?? { start: 0, end: 0 }])).toEqual(["( a ) , ARRAY [ ( b ) ]"]);
		expect(parenGroup(tokenize("f(a"), 1)).toBeUndefined();
		expect(parenGroup(tokenize("f a"), 1)).toBeUndefined();
	});

	test("a search stays at its depth and in its group", () => {
		const tokens = tokenize("(SELECT a FROM (SELECT 1 LIMIT 1) t) LIMIT 2");

		expect(keywordAt(tokens, 1, ["LIMIT"])).toBe(-1);
		expect(keywordAt(tokens, 0, ["LIMIT"])).toBe(tokens.length - 2);
		expect(keywordAt(tokens, 0, ["LIMIT"], 3)).toBe(-1);
		expect(indexAtDepthZero(tokens, 1, ({ text }) => text === "FROM")).toBe(3);
	});

	test("both ends of a group carry the depth around it", () => {
		expect(nestingDepths(tokenize("a([b])"))).toEqual([0, 0, 1, 2, 1, 0]);
	});
});
