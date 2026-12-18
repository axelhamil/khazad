import { describe, expect, test } from "bun:test";
import { type TableFacts, tableFindings } from "../domain/plan-analysis.ts";

const ANALYZED: TableFacts = {
	name: "public.orders",
	schema: "public",
	table: "orders",
	rows: 50_000,
	pages: 222,
	currentPages: 222,
	liveRows: 50_000,
	vacuumedSinceAnalyze: false,
	hasStats: true,
	modifiedSinceAnalyze: 0,
};

function staleRules(table: Partial<TableFacts>): string[] {
	return tableFindings([{ ...ANALYZED, ...table }])
		.map((finding) => finding.rule)
		.filter((rule) => rule === "stale_stats");
}

describe("stale_stats", () => {
	test("a seed analyzed in its own session is not stale, though its counters flushed after ANALYZE", () => {
		expect(staleRules({ liveRows: 100_000, modifiedSinceAnalyze: 50_000 })).toEqual([]);
	});

	test("rows inserted, updated or deleted after ANALYZE from another session make the statistics stale, VACUUM after them too", () => {
		expect(staleRules({ currentPages: 288, liveRows: 65_000, modifiedSinceAnalyze: 15_000 })).toEqual(["stale_stats"]);
		expect(staleRules({ liveRows: 35_000, modifiedSinceAnalyze: 15_000 })).toEqual(["stale_stats"]);
		expect(
			staleRules({
				rows: 65_000,
				pages: 288,
				currentPages: 288,
				liveRows: 65_000,
				modifiedSinceAnalyze: 15_000,
				vacuumedSinceAnalyze: true,
			}),
		).toEqual(["stale_stats"]);
	});

	test("the ANALYZE hint quotes the table so a mixed-case or spaced name runs as written", () => {
		const hints = tableFindings([{ ...ANALYZED, schema: "Shop", table: "Order Items", hasStats: false }])
			.filter((finding) => finding.rule === "stale_stats")
			.map((finding) => finding.hint);

		expect(hints).toEqual(['no statistics: ANALYZE "Shop"."Order Items" (or --analyze) before trusting the plan']);
	});
});
