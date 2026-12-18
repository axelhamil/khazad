import { describe, expect, test } from "bun:test";
import { budgetProblems, estimateTokens, TOKEN_BUDGET } from "../token-budget.ts";

describe("estimateTokens", () => {
	test("is the character count over 4, rounded up, and deterministic", () => {
		expect(estimateTokens("")).toBe(0);
		expect(estimateTokens("abcd")).toBe(1);
		expect(estimateTokens("abcde")).toBe(2);
		expect(estimateTokens("abcde")).toBe(estimateTokens("abcde"));
	});
});

describe("budgetProblems", () => {
	test("is empty at the budget and names the file one token above it", () => {
		const atBudget = "a".repeat(TOKEN_BUDGET * 4);

		expect(budgetProblems([{ relativePath: "claude/x.md", content: atBudget }])).toEqual([]);
		expect(budgetProblems([{ relativePath: "claude/x.md", content: `${atBudget}a` }])).toEqual([
			`claude/x.md: about ${TOKEN_BUDGET + 1} tokens, over the budget of ${TOKEN_BUDGET}`,
		]);
	});
});
