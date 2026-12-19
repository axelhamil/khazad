import { isWord, parenStep, type Token } from "./sql-text.ts";

/** Consecutive tokens by position, `end` exclusive. */
export interface TokenRange {
	start: number;
	end: number;
}

/**
 * Nesting depth of every token, parentheses and brackets alike: a comma of `ARRAY[a, b]` is one level below the
 * list that holds the array. An opening and its closing token carry the depth around them.
 */
export function nestingDepths(tokens: readonly Token[]): number[] {
	let depth = 0;

	return tokens.map((token) => {
		const step = nestingStep(token);
		const around = step < 0 ? depth + step : depth;

		depth += step;

		return around;
	});
}

/** The tokens between the parenthesis at `open` and the one that closes it; undefined when there is no such pair. */
export function parenGroup(tokens: readonly Token[], open: number): TokenRange | undefined {
	if (tokens[open]?.text !== "(") return undefined;

	const end = walk(tokens, { start: open + 1, end: tokens.length }, () => false);

	return end < tokens.length ? { start: open + 1, end } : undefined;
}

/** The items of a comma separated list, as ranges; a comma inside parentheses or brackets separates nothing. */
export function splitTopLevel(
	tokens: readonly Token[],
	{ start, end }: TokenRange = { start: 0, end: tokens.length },
): TokenRange[] {
	const items: TokenRange[] = [];

	for (let from = start; from < end; ) {
		const comma = walk(tokens, { start: from, end }, isComma);

		if (comma > from) items.push({ start: from, end: comma });

		from = comma + 1;
	}

	return items;
}

/**
 * Position of the first token from `from` on that passes `test` at the depth of `from`, before `end`, or -1.
 * Contract: never leaves the group `from` is in.
 */
export function indexAtDepthZero(
	tokens: readonly Token[],
	from: number,
	test: (token: Token) => boolean,
	end: number = tokens.length,
): number {
	const index = walk(tokens, { start: from, end }, test);
	const token = tokens[index];

	return index < end && token && test(token) ? index : -1;
}

/** `indexAtDepthZero` for one of the keywords, given uppercased. */
export function keywordAt(tokens: readonly Token[], from: number, keywords: string[], end?: number): number {
	return indexAtDepthZero(tokens, from, (token) => isWord(token, ...keywords), end);
}

function walk(tokens: readonly Token[], { start, end }: TokenRange, stop: (token: Token) => boolean): number {
	let depth = 0;

	for (let index = start; index < end; index += 1) {
		const token = tokens[index];

		if (!token) break;

		if (depth === 0 && stop(token)) return index;

		depth += nestingStep(token);

		if (depth < 0) return index;
	}

	return end;
}

function nestingStep(token: Token): number {
	if (token.kind !== "symbol") return 0;

	if (token.text === "[") return 1;

	return token.text === "]" ? -1 : parenStep(token);
}

function isComma({ kind, text }: Token): boolean {
	return kind === "symbol" && text === ",";
}
