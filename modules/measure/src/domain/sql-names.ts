import { type Token, unquoteIdentifier } from "@packages/kit/sql-text";

export interface TableRef {
	schema?: string;
	name: string;
}

export interface NamedTable {
	table: TableRef;
	alias: string;
	next: number;
}

const NOT_ALIASES = new Set([
	"WHERE",
	"JOIN",
	"INNER",
	"LEFT",
	"RIGHT",
	"FULL",
	"CROSS",
	"NATURAL",
	"LATERAL",
	"ON",
	"USING",
	"GROUP",
	"ORDER",
	"LIMIT",
	"OFFSET",
	"UNION",
	"EXCEPT",
	"INTERSECT",
	"HAVING",
	"WINDOW",
	"FOR",
	"RETURNING",
	"SET",
	"AS",
	"FETCH",
	"VALUES",
	"SELECT",
	"DEFAULT",
	"OVERRIDING",
]);

export function readTable(tokens: Token[], from: number): NamedTable | undefined {
	const start = isWord(tokens[from], "ONLY") ? from + 1 : from;
	const first = tokens[start];

	if (!isName(first) || NOT_ALIASES.has(first.text.toUpperCase())) return undefined;

	const qualified = tokens[start + 1]?.text === "." && isName(tokens[start + 2]);
	const table: TableRef = qualified
		? { schema: unquote(first), name: unquote(tokens[start + 2] ?? first) }
		: { name: unquote(first) };
	let next = start + (qualified ? 3 : 1);

	if (tokens[next]?.text.toUpperCase() === "AS") next += 1;

	const aliasToken = tokens[next];

	if (isName(aliasToken) && (aliasToken.kind === "identifier" || !NOT_ALIASES.has(aliasToken.text.toUpperCase())))
		return { table, alias: unquote(aliasToken), next: next + 1 };

	return { table, alias: table.name, next };
}

export function isName(token: Token | undefined): token is Token {
	return token?.kind === "word" || token?.kind === "identifier";
}

export function unquote(token: Token): string {
	return token.kind === "identifier" ? unquoteIdentifier(token.text) : token.text.toLowerCase();
}

export function isWord(token: Token | undefined, ...words: string[]): boolean {
	return token?.kind === "word" && words.includes(token.text.toUpperCase());
}
