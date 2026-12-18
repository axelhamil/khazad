import { describe, expect, test } from "bun:test";
import { budgetProblems, TOKEN_BUDGET } from "../token-budget.ts";

describe("budgetProblems", () => {
	test("is empty at the budget and names the file one token above it", () => {
		const atBudget = "a".repeat(TOKEN_BUDGET * 4);

		expect(budgetProblems([{ relativePath: "claude/x.md", content: atBudget }])).toEqual([]);
		expect(budgetProblems([{ relativePath: "claude/x.md", content: `${atBudget}a` }])).toEqual([
			`claude/x.md: about ${TOKEN_BUDGET + 1} tokens, over the budget of ${TOKEN_BUDGET}`,
		]);
	});
});
