import { identifierName, isName, type Token } from "@packages/kit/sql-text";

export interface QualifiedName {
	name: string;
	sql: string;
	next: number;
}

export function word(tokens: readonly Token[], index: number): string | undefined {
	const token = tokens[index];

	return token?.kind === "word" ? token.text.toUpperCase() : undefined;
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

export function textOf(sql: string, tokens: readonly Token[]): string {
	const first = tokens[0];
	const last = tokens[tokens.length - 1];

	return first && last ? sql.slice(first.start, last.end) : "";
}
