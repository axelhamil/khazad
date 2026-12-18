import { quoteIdentifier, type Token, tokenize, unquoteIdentifier } from "@packages/kit/sql-text";

const COMPARISONS = new Set(["=", "<", "<=", ">", ">=", "LIKE", "ILIKE"]);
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
]);
const TABLE_KEYWORDS = new Set(["FROM", "JOIN", "UPDATE", "INTO"]);
const PAGE_SIZE = "10";
const FIRST_PAGE = "0";

export interface TableRef {
	schema?: string;
	name: string;
}

export interface ColumnRef {
	qualifier?: string;
	column: string;
}

type ParamShape = "scalar" | "array";

export interface ParamMatch {
	param: number;
	column: ColumnRef;
	operator: string;
	shape: ParamShape;
}

export interface PickedValue {
	text: string;
	rule: string;
}

export type RowClause = "LIMIT" | "OFFSET";

export function matchParams(sql: string): {
	matches: ParamMatch[];
	tables: Map<string, TableRef>;
	clauses: Map<number, RowClause>;
} {
	const tokens = tokenize(sql);
	const matches = tokens.flatMap((token, index) => (token.kind === "param" ? matchAt(tokens, index) : []));
	const unique = new Map<number, ParamMatch>();

	for (const match of matches) if (!unique.has(match.param)) unique.set(match.param, match);

	return {
		matches: [...unique.values()].sort((a, b) => a.param - b.param),
		tables: tableAliases(tokens),
		clauses: rowClauses(tokens),
	};
}

export function literalValue(clause: RowClause | undefined, type: string): PickedValue | undefined {
	if (clause === "LIMIT")
		return { text: PAGE_SIZE, rule: `LIMIT hidden by pg_stat_statements: a page of ${PAGE_SIZE}` };

	if (clause === "OFFSET") return { text: FIRST_PAGE, rule: "OFFSET hidden by pg_stat_statements: the first page" };

	if (type === "boolean")
		return { text: "true", rule: "boolean literal hidden by pg_stat_statements: Drizzle's on true" };

	if (type === "json" || type === "jsonb")
		return { text: "[]", rule: `${type} literal hidden by pg_stat_statements: Drizzle's empty '[]'` };

	return undefined;
}

export function qualifiedName(table: TableRef): string {
	return table.schema ? `${quoteIdentifier(table.schema)}.${quoteIdentifier(table.name)}` : quoteIdentifier(table.name);
}

export function columnLabel(column: ColumnRef): string {
	return column.qualifier ? `${column.qualifier}.${column.column}` : column.column;
}

export function pickStatisticValues(
	mcv: string[],
	hist: string[],
): { hot: PickedValue; cold: PickedValue } | undefined {
	const firstMcv = mcv[0];
	const lastMcv = mcv[mcv.length - 1];

	if (firstMcv !== undefined && lastMcv !== undefined)
		return {
			hot: { text: firstMcv, rule: "most_common_vals[1]" },
			cold: { text: lastMcv, rule: `most_common_vals[${mcv.length}] (last)` },
		};

	const median = Math.floor(hist.length / 2);
	const medianBound = hist[median];
	const firstBound = hist[0];

	if (medianBound === undefined || firstBound === undefined) return undefined;

	return {
		hot: { text: medianBound, rule: `histogram_bounds[${median + 1}] (median bound)` },
		cold: { text: firstBound, rule: "histogram_bounds[1]" },
	};
}

function rowClauses(tokens: Token[]): Map<number, RowClause> {
	const clauses = new Map<number, RowClause>();

	for (const [index, token] of tokens.entries()) {
		const clause = token.kind === "param" ? clauseBefore(tokens, index) : undefined;

		if (clause) clauses.set(Number(token.text.slice(1)), clause);
	}

	return clauses;
}

function clauseBefore(tokens: Token[], index: number): RowClause | undefined {
	const last = tokens[index - 1]?.text.toUpperCase();
	const fetch = tokens[index - 2]?.text.toUpperCase();

	if (last === "LIMIT") return "LIMIT";

	if (last === "OFFSET") return "OFFSET";

	return fetch === "FETCH" && (last === "FIRST" || last === "NEXT") ? "LIMIT" : undefined;
}

function matchAt(tokens: Token[], index: number): ParamMatch[] {
	const param = Number(tokens[index]?.text.slice(1));
	const anyMatch = matchAny(tokens, index, param);

	if (anyMatch) return [anyMatch];

	const inMatch = matchIn(tokens, index, param);

	if (inMatch) return [inMatch];

	const operator = operatorBefore(tokens, index);

	if (!operator) return [];

	const column = columnEndingAt(tokens, index - operator.width - 1);

	return column ? [{ param, column, operator: operator.text, shape: "scalar" }] : [];
}

function matchAny(tokens: Token[], index: number, param: number): ParamMatch | undefined {
	const open = tokens[index - 1];
	const any = tokens[index - 2];
	const equals = tokens[index - 3];

	if (open?.text !== "(" || any?.text.toUpperCase() !== "ANY" || equals?.text !== "=") return undefined;

	const column = columnEndingAt(tokens, index - 4);

	return column ? { param, column, operator: "= ANY", shape: "array" } : undefined;
}

function matchIn(tokens: Token[], index: number, param: number): ParamMatch | undefined {
	let cursor = index - 1;

	while (tokens[cursor]?.text === "," && tokens[cursor - 1]?.kind === "param") cursor -= 2;

	if (tokens[cursor]?.text !== "(" || tokens[cursor - 1]?.text.toUpperCase() !== "IN") return undefined;

	const column = columnEndingAt(tokens, cursor - 2);

	return column ? { param, column, operator: "IN", shape: "scalar" } : undefined;
}

function operatorBefore(tokens: Token[], index: number): { text: string; width: number } | undefined {
	const last = tokens[index - 1];
	const previous = tokens[index - 2];

	if (!last) return undefined;

	if (last.kind === "word") {
		const word = last.text.toUpperCase();

		return COMPARISONS.has(word) ? { text: word, width: 1 } : undefined;
	}

	const pair = previous?.kind === "symbol" && previous.end === last.start ? `${previous.text}${last.text}` : "";

	if (pair !== "") return COMPARISONS.has(pair) ? { text: pair, width: 2 } : undefined;

	return COMPARISONS.has(last.text) ? { text: last.text, width: 1 } : undefined;
}

function columnEndingAt(tokens: Token[], index: number): ColumnRef | undefined {
	const last = tokens[index];

	if (!isName(last)) return undefined;

	const column = unquote(last);
	const dot = tokens[index - 1];
	const qualifier = tokens[index - 2];

	if (dot?.text !== "." || !isName(qualifier)) return { column };

	return { qualifier: unquote(qualifier), column };
}

function tableAliases(tokens: Token[]): Map<string, TableRef> {
	const tables = new Map<string, TableRef>();
	let index = 0;

	while (index < tokens.length) {
		const word = tokens[index]?.text.toUpperCase() ?? "";

		index += 1;

		if (tokens[index - 1]?.kind !== "word" || !TABLE_KEYWORDS.has(word)) continue;

		index = readTableList(tokens, index, tables);
	}

	return tables;
}

function readTableList(tokens: Token[], start: number, tables: Map<string, TableRef>): number {
	let index = start;

	while (true) {
		const read = readTable(tokens, index);

		if (!read) return index;

		tables.set(read.alias, read.table);

		if (read.alias !== read.table.name && !tables.has(read.table.name)) tables.set(read.table.name, read.table);

		index = read.next;

		if (tokens[index]?.text !== ",") return index;

		index += 1;
	}
}

function readTable(tokens: Token[], start: number): { table: TableRef; alias: string; next: number } | undefined {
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

function isName(token: Token | undefined): token is Token {
	return token?.kind === "word" || token?.kind === "identifier";
}

function unquote(token: Token): string {
	return token.kind === "identifier" ? unquoteIdentifier(token.text) : token.text.toLowerCase();
}
