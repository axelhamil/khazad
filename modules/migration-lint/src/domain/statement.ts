import { indexAtDepthZero, keywordAt, parenGroup, splitTopLevel } from "@packages/kit/sql-cursor";
import { identifierName, lineAt, splitStatements, type Token, tokenize } from "@packages/kit/sql-text";
import { readName, skipWords, textOf, word } from "./sql-names.ts";

export interface ColumnDef {
	name: string;
	typeSql: string;
	defaultSql?: string;
	volatileDefault: boolean;
	generated?: "identity" | "stored" | "virtual";
}

type ConstraintType = "check" | "foreign_key" | "unique" | "primary_key" | "exclude";

export type Action =
	| { type: "create_table"; columns: ColumnDef[] }
	| { type: "create_index"; concurrently: boolean; concurrentSql: string }
	| { type: "add_column"; column: ColumnDef }
	| { type: "alter_type"; column: string; typeSql: string; using: boolean }
	| { type: "set_not_null"; column: string }
	| {
			type: "add_constraint";
			constraint: ConstraintType;
			name?: string;
			sql: string;
			notValid: boolean;
			usingIndex: boolean;
			notNullColumn?: string;
			columnsSql?: string;
	  }
	| { type: "validate_constraint"; name: string }
	| { type: "disable_row_security" }
	| { type: "other" };

export interface TableRef {
	name: string;
	sql: string;
}

export interface Statement {
	line: number;
	sql: string;
	table?: TableRef;
	actions: Action[];
}

const COLUMN_STOP_WORDS = new Set([
	"CONSTRAINT",
	"NOT",
	"NULL",
	"DEFAULT",
	"PRIMARY",
	"UNIQUE",
	"REFERENCES",
	"CHECK",
	"GENERATED",
	"COLLATE",
]);

const TABLE_CONSTRAINT_WORDS = new Set(["CONSTRAINT", "CHECK", "FOREIGN", "UNIQUE", "PRIMARY", "EXCLUDE", "LIKE"]);

const CONSTRAINT_TYPES: Record<string, ConstraintType> = {
	CHECK: "check",
	FOREIGN: "foreign_key",
	UNIQUE: "unique",
	PRIMARY: "primary_key",
	EXCLUDE: "exclude",
};

const NON_VOLATILE_FUNCTIONS = new Set([
	"now",
	"statement_timestamp",
	"transaction_timestamp",
	"current_setting",
	"lower",
	"upper",
	"length",
	"coalesce",
	"nullif",
	"to_timestamp",
	"to_jsonb",
	"to_json",
	"json_build_object",
	"jsonb_build_object",
	"json_build_array",
	"jsonb_build_array",
	"make_interval",
	"date_trunc",
	"timezone",
]);

export function parseStatements(sql: string): Statement[] {
	return splitStatements(tokenize(sql)).map((tokens) => parseStatement(sql, tokens));
}

function parseStatement(sql: string, tokens: Token[]): Statement {
	const start = tokens[0]?.start ?? 0;
	const statement = { line: lineAt(sql, start), sql: textOf(sql, tokens) };

	if (word(tokens, 0) === "ALTER" && word(tokens, 1) === "TABLE")
		return { ...statement, ...parseAlterTable(sql, tokens) };

	if (word(tokens, 0) !== "CREATE") return { ...statement, actions: [{ type: "other" }] };

	const tableAt = wordIndex(tokens, "TABLE", 4);

	if (tableAt > 0) return { ...statement, ...parseCreateTable(sql, tokens, tableAt) };

	const indexAt = wordIndex(tokens, "INDEX", 3);

	if (indexAt > 0) return { ...statement, ...parseCreateIndex(sql, tokens, indexAt) };

	return { ...statement, actions: [{ type: "other" }] };
}

function wordIndex(tokens: Token[], wanted: string, within: number): number {
	return tokens.slice(0, within).findIndex((_, index) => word(tokens, index) === wanted);
}

function parseCreateTable(sql: string, tokens: Token[], tableAt: number) {
	const table = readName(sql, tokens, skipWords(tokens, tableAt + 1, ["IF", "NOT", "EXISTS"]));
	const group = table ? parenGroup(tokens, table.next) : undefined;

	if (!table || !group) return { actions: [{ type: "other" } as const] };

	const columns = splitTopLevel(tokens, group)
		.map(({ start, end }) => tokens.slice(start, end))
		.filter((definition) => !TABLE_CONSTRAINT_WORDS.has(word(definition, 0) ?? ""))
		.flatMap((definition) => columnDef(sql, definition) ?? []);

	return { table: tableRef(table), actions: [{ type: "create_table", columns } as const] };
}

function parseCreateIndex(sql: string, tokens: Token[], indexAt: number) {
	const concurrently = word(tokens, indexAt + 1) === "CONCURRENTLY";
	const onAt = keywordAt(tokens, indexAt, ["ON"]);
	const table = onAt === -1 ? undefined : readName(sql, tokens, skipWords(tokens, onAt + 1, ["ONLY"]));
	const indexWord = tokens[indexAt];

	if (!table || !indexWord) return { actions: [{ type: "other" } as const] };

	const statement = textOf(sql, tokens);
	const offset = indexWord.end - (tokens[0]?.start ?? 0);
	const concurrentSql = `${statement.slice(0, offset)} CONCURRENTLY${statement.slice(offset)}`;

	return { table: tableRef(table), actions: [{ type: "create_index", concurrently, concurrentSql } as const] };
}

function parseAlterTable(sql: string, tokens: Token[]) {
	const nameAt = skipWords(tokens, skipWords(tokens, 2, ["IF", "EXISTS"]), ["ONLY"]);
	const table = readName(sql, tokens, nameAt);

	if (!table) return { actions: [{ type: "other" } as const] };

	const actions = splitTopLevel(tokens, { start: table.next, end: tokens.length }).map(({ start, end }) =>
		parseAction(sql, tokens.slice(start, end)),
	);

	return { table: tableRef(table), actions };
}

function tableRef({ name, sql }: { name: string; sql: string }): TableRef {
	return { name, sql };
}

function parseAction(sql: string, tokens: Token[]): Action {
	const first = word(tokens, 0);

	if (first === "ADD") return parseAdd(sql, tokens);

	if (first === "ALTER") return parseAlterColumn(sql, tokens);

	if (disablesRowSecurity(tokens)) return { type: "disable_row_security" };

	if (first === "VALIDATE" && word(tokens, 1) === "CONSTRAINT") {
		const name = tokens[2];

		return name ? { type: "validate_constraint", name: identifierName(name) } : { type: "other" };
	}

	return { type: "other" };
}

function disablesRowSecurity(tokens: Token[]): boolean {
	const from = skipWords(tokens, 0, ["NO", "FORCE"]) || skipWords(tokens, 0, ["DISABLE"]);

	return from > 0 && skipWords(tokens, from, ["ROW", "LEVEL", "SECURITY"]) === from + 3;
}

function parseAdd(sql: string, tokens: Token[]): Action {
	const second = word(tokens, 1) ?? "";

	if (second === "CONSTRAINT" || CONSTRAINT_TYPES[second]) return parseConstraint(sql, tokens.slice(1));

	const column = columnDef(
		sql,
		tokens.slice(skipWords(tokens, skipWords(tokens, 1, ["COLUMN"]), ["IF", "NOT", "EXISTS"])),
	);

	return column ? { type: "add_column", column } : { type: "other" };
}

function parseConstraint(sql: string, tokens: Token[]): Action {
	const named = word(tokens, 0) === "CONSTRAINT";
	const nameToken = named ? tokens[1] : undefined;
	const body = named ? tokens.slice(2) : tokens;
	const constraint = CONSTRAINT_TYPES[word(body, 0) ?? ""];

	if (!constraint) return { type: "other" };

	const words = body.filter((token) => token.kind === "word").map((token) => token.text.toUpperCase());
	const groupAt = body.findIndex((token) => token.text === "(");
	const group = groupAt === -1 ? undefined : parenGroup(body, groupAt);

	return {
		type: "add_constraint",
		constraint,
		...(nameToken ? { name: identifierName(nameToken) } : {}),
		sql: textOf(sql, tokens),
		notValid: words.at(-2) === "NOT" && words.at(-1) === "VALID",
		usingIndex: words.some((item, index) => item === "USING" && words[index + 1] === "INDEX"),
		...notNullColumn(constraint, group && body.slice(group.start, group.end)),
		...(group ? { columnsSql: textOf(sql, body.slice(groupAt, group.end + 1)) } : {}),
	};
}

function notNullColumn(constraint: ConstraintType, inner: Token[] | undefined): { notNullColumn?: string } {
	const [column, is, not, nil, ...rest] = inner ?? [];
	const shape = [is, not, nil].map((token) => token?.text.toUpperCase()).join(" ");

	if (constraint !== "check" || !column || rest.length > 0 || shape !== "IS NOT NULL") return {};

	return { notNullColumn: identifierName(column) };
}

function parseAlterColumn(sql: string, tokens: Token[]): Action {
	const nameAt = skipWords(tokens, 1, ["COLUMN"]);
	const nameToken = tokens[nameAt];

	if (!nameToken) return { type: "other" };

	const column = identifierName(nameToken);
	const rest = nameAt + 1;

	if (skipWords(tokens, rest, ["SET", "NOT", "NULL"]) !== rest) return { type: "set_not_null", column };

	const typeAt = Math.max(skipWords(tokens, rest, ["SET", "DATA", "TYPE"]), skipWords(tokens, rest, ["TYPE"]));

	if (typeAt === rest) return { type: "other" };

	const usingAt = keywordAt(tokens, typeAt, ["USING"]);
	const typeTokens = tokens.slice(typeAt, usingAt === -1 ? undefined : usingAt);

	return { type: "alter_type", column, typeSql: textOf(sql, typeTokens), using: usingAt !== -1 };
}

function columnDef(sql: string, tokens: Token[]): ColumnDef | undefined {
	const [nameToken] = tokens;

	if (!nameToken) return undefined;

	const stopAt = nextStopWord(tokens, 1);
	const typeTokens = tokens.slice(1, stopAt === -1 ? undefined : stopAt);
	const defaultTokens = clauseAfter(tokens, "DEFAULT");
	const generated = generatedKind(tokens);

	return {
		name: identifierName(nameToken),
		typeSql: textOf(sql, typeTokens),
		...(defaultTokens.length > 0 ? { defaultSql: textOf(sql, defaultTokens) } : {}),
		volatileDefault: isVolatile(defaultTokens),
		...(generated ? { generated } : {}),
	};
}

function nextStopWord(tokens: Token[], from: number): number {
	return indexAtDepthZero(
		tokens,
		from,
		(token) => token.kind === "word" && COLUMN_STOP_WORDS.has(token.text.toUpperCase()),
	);
}

function clauseAfter(tokens: Token[], keyword: string): Token[] {
	const at = keywordAt(tokens, 1, [keyword]);

	if (at === -1) return [];

	const end = nextStopWord(tokens, at + 2);

	return tokens.slice(at + 1, end === -1 ? undefined : end);
}

function generatedKind(tokens: Token[]): ColumnDef["generated"] {
	const words = tokens.filter((token) => token.kind === "word").map((token) => token.text.toUpperCase());
	const at = words.indexOf("GENERATED");

	if (at === -1) return undefined;

	if (words.includes("IDENTITY")) return "identity";

	return words.slice(at).includes("STORED") ? "stored" : "virtual";
}

function isVolatile(tokens: Token[]): boolean {
	return tokens.some((token, index) => {
		const cast = tokens[index - 1]?.text === ":";
		const called = !cast && tokens[index + 1]?.text === "(" && (token.kind === "word" || token.kind === "identifier");

		return called && !NON_VOLATILE_FUNCTIONS.has(identifierName(token).toLowerCase());
	});
}
