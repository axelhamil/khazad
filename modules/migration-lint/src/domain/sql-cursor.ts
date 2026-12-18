import { type Token, unquoteIdentifier } from "@packages/kit/sql-text";

export interface QualifiedName {
	name: string;
	sql: string;
	next: number;
}

export function word(tokens: readonly Token[], index: number): string | undefined {
	const token = tokens[index];

	return token?.kind === "word" ? token.text.toUpperCase() : undefined;
}

export function isWord(token: Token, expected: string): boolean {
	return token.kind === "word" && token.text.toUpperCase() === expected;
}

export function skipWords(tokens: readonly Token[], index: number, words: readonly string[]): number {
	const matches = words.every((expected, offset) => word(tokens, index + offset) === expected);

	return matches ? index + words.length : index;
}

export function readName(sql: string, tokens: readonly Token[], index: number): QualifiedName | undefined {
	const parts: string[] = [];
	let cursor = index;

	for (let token = tokens[cursor]; isName(token); token = tokens[cursor]) {
		parts.push(identifierName(token));

		if (tokens[cursor + 1]?.text !== ".") break;

		cursor += 2;
	}

	const first = tokens[index];
	const last = tokens[cursor];

	if (!first || !last || parts.length === 0) return undefined;

	return { name: parts.join("."), sql: sql.slice(first.start, last.end), next: cursor + 1 };
}

export function splitTopLevel(tokens: readonly Token[]): Token[][] {
	const parts: Token[][] = [[]];
	let depth = 0;

	for (const token of tokens) {
		depth += depthStep(token);

		if (token.text === "," && token.kind === "symbol" && depth === 0) parts.push([]);
		else parts[parts.length - 1]?.push(token);
	}

	return parts.filter((part) => part.length > 0);
}

export function parenGroup(tokens: readonly Token[], open: number): { inner: Token[]; close: number } | undefined {
	if (tokens[open]?.text !== "(") return undefined;

	let depth = 0;

	for (let index = open; index < tokens.length; index++) {
		const token = tokens[index];

		if (token) depth += depthStep(token);

		if (depth === 0) return { inner: tokens.slice(open + 1, index), close: index };
	}

	return undefined;
}

export function indexAtDepthZero(tokens: readonly Token[], from: number, test: (token: Token) => boolean): number {
	let depth = 0;

	for (let index = from; index < tokens.length; index++) {
		const token = tokens[index];

		if (!token) continue;

		if (depth === 0 && test(token)) return index;

		depth += depthStep(token);
	}

	return -1;
}

export function keywordAt(tokens: readonly Token[], from: number, keyword: string): number {
	return indexAtDepthZero(tokens, from, (token) => isWord(token, keyword));
}

export function textOf(sql: string, tokens: readonly Token[]): string {
	const first = tokens[0];
	const last = tokens[tokens.length - 1];

	return first && last ? sql.slice(first.start, last.end) : "";
}

function depthStep(token: Token): number {
	if (token.kind !== "symbol") return 0;

	if (token.text === "(") return 1;

	return token.text === ")" ? -1 : 0;
}

function isName(token: Token | undefined): token is Token {
	return token?.kind === "word" || token?.kind === "identifier";
}

export function identifierName(token: Token): string {
	return token.kind === "identifier" ? unquoteIdentifier(token.text) : token.text.toLowerCase();
}
