import { describe, expect, test } from "bun:test";
import {
	type AgentEvalQuery,
	type AgentEvalResult,
	agentTotals,
	judgeQuery,
	parseAgentEvalResult,
	renderAgentTable,
} from "./agent-results.ts";

const USER_ID_FIX = [{ table: "activity_logs", leadingColumn: "user_id" }];
const USAGE = {
	inputTokens: 1000,
	outputTokens: 500,
	cacheReadTokens: 8000,
	cacheWriteTokens: 2000,
	costUsd: 1.2,
	durationMs: 60_000,
};

function query(overrides: Partial<AgentEvalQuery>): AgentEvalQuery {
	return {
		run: "get-activity-logs",
		statement: "s1:0000000000000001",
		decision: "propose",
		indexes: ["CREATE INDEX ON activity_logs (user_id, timestamp DESC)"],
		verify: "keep",
		verifier: "confirmed",
		expected: "fix",
		correct: true,
		...overrides,
	};
}

function result(queries: AgentEvalQuery[]): AgentEvalResult {
	return {
		schemaVersion: 1,
		date: "2026-12-18T10:00:00.000Z",
		model: "claude-sonnet-5-5",
		models: ["claude-sonnet-5-5", "claude-opus-5-5"],
		harness: "claude-code",
		app: { repository: "https://github.com/nextjs/saas-starter", commit: "6e33e58b" },
		khazadCommit: "abc1234",
		queries,
		usage: USAGE,
		totals: agentTotals(queries, USAGE),
	};
}

describe("judgeQuery", () => {
	test("a confirmed index on the labeled table and leading column is a correct proposal", () => {
		expect(
			judgeQuery(USER_ID_FIX, ['CREATE INDEX "a" ON "public"."activity_logs" USING btree ("user_id")'], "confirmed"),
		).toEqual({ expected: "fix", correct: true });
	});

	test("a confirmed index leading with another column is a wrong proposal", () => {
		expect(judgeQuery(USER_ID_FIX, ["CREATE INDEX ON activity_logs (timestamp, user_id)"], "confirmed")).toEqual({
			expected: "fix",
			correct: false,
		});
	});

	test("a confirmed proposal on a query labeled without a defect is wrong", () => {
		expect(judgeQuery(undefined, ["CREATE INDEX ON users (id)"], "confirmed")).toEqual({
			expected: "no_fix",
			correct: false,
		});
	});

	test("a proposal the verifier did not keep is not judged", () => {
		expect(judgeQuery(USER_ID_FIX, ["CREATE INDEX ON activity_logs (user_id)"], "rejected")).toEqual({
			expected: "fix",
			correct: null,
		});
	});
});

describe("agentTotals", () => {
	test("precision is correct kept proposals over kept ones, cost and tokens are per query", () => {
		const totals = agentTotals(
			[
				query({}),
				query({ run: "get-user", expected: "no_fix", correct: false }),
				query({ run: "sign-in", verifier: "rejected", correct: null }),
				query({ run: "get-team", decision: "no_fix", indexes: [], verify: null, verifier: null, correct: null }),
			],
			USAGE,
		);

		expect(totals).toMatchObject({ queries: 4, proposals: 3, kept: 2, keptCorrect: 1, precision: 0.5 });
		expect(totals.missedFixes).toBe(2);
		expect(totals.tokensPerQuery).toBe(2875);
		expect(totals.costPerQueryUsd).toBeCloseTo(0.3);
	});

	test("precision is null when the verifier kept nothing", () => {
		expect(agentTotals([query({ verifier: "rejected", correct: null })], USAGE).precision).toBeNull();
	});
});

describe("parseAgentEvalResult", () => {
	test("a result written by the eval parses back", () => {
		const written = result([query({})]);

		expect(parseAgentEvalResult(JSON.parse(JSON.stringify(written)))).toEqual({ ok: true, result: written });
	});

	test("a result with a missing token count or an unknown verifier decision is refused with its path", () => {
		const broken = JSON.parse(JSON.stringify(result([query({})])));

		delete broken.usage.outputTokens;
		broken.queries[0].verifier = "maybe";

		const parsed = parseAgentEvalResult(broken);

		expect(parsed.ok).toBe(false);
		expect(parsed.ok ? [] : parsed.reasons).toEqual([
			"queries.0.verifier: not one of confirmed, downgraded, rejected, unverified, null",
			"usage.outputTokens: not a number",
		]);
	});
});

describe("renderAgentTable", () => {
	test("the table has one row per query and a totals line with precision, tokens and cost per query", () => {
		const table = renderAgentTable(result([query({})]));

		expect(table).toContain(
			"| get-activity-logs | propose | CREATE INDEX ON activity_logs (user_id, timestamp DESC) | keep | confirmed | fix | yes |",
		);
		expect(table).toContain("precision 1.00 (1/1 kept), 11,500 tokens and $1.20 per query, model claude-sonnet-5-5");
	});
});
