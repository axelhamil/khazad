/**
 * Ceiling, in estimated tokens, of any generated agent or command file (its prompt included). A
 * ratchet: lower it when the prompt shrinks, raise it only with a reason in the commit, since
 * every session pays for the whole prompt and fiches are loaded on demand with `khazad rules`.
 */
export const TOKEN_BUDGET = 6500;

const CHARACTERS_PER_TOKEN = 4;

/**
 * Estimated token count of `text`: characters over a fixed 4, rounded up. Approximate by design
 * (no tokenizer, same answer everywhere); it exists to catch growth, not to count precisely.
 */
export function estimateTokens(text: string): number {
	return Math.ceil(text.length / CHARACTERS_PER_TOKEN);
}

/**
 * One line per file of `files` whose estimated size is above `TOKEN_BUDGET`; `[]` when all fit.
 */
export function budgetProblems(files: readonly { relativePath: string; content: string }[]): string[] {
	return files.flatMap((file) => {
		const tokens = estimateTokens(file.content);

		if (tokens <= TOKEN_BUDGET) return [];

		return [`${file.relativePath}: about ${tokens} tokens, over the budget of ${TOKEN_BUDGET}`];
	});
}
