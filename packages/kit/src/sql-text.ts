/** Kinds the SQL tokenizer emits; literals and quoted identifiers are opaque single tokens. */
export type TokenKind = "word" | "param" | "semicolon" | "string" | "identifier" | "symbol";

/** A token with its offsets in the original SQL text, end exclusive. */
export interface Token {
	kind: TokenKind;
	text: string;
	start: number;
	end: number;
}

const IDENT_START = "A-Za-z_\\u0080-\\uFFFF";
const IDENT_CONT = `${IDENT_START}0-9`;
const WORD_START = new RegExp(`[${IDENT_START}]`);
const WORD_CHAR = new RegExp(`[${IDENT_CONT}$]`);
const DOLLAR_TAG = new RegExp(`^\\$([${IDENT_START}][${IDENT_CONT}]*)?\\$`);
const DIGIT = /[0-9]/;
const SPACE = /[ \t\n\r\f\v]/;

/**
 * Splits SQL into tokens while skipping comments and keeping literals opaque, so keyword checks
 * never match text inside strings, quoted identifiers, dollar-quoted bodies or comments.
 * Contract: words are returned as written; callers compare them uppercased. Lexes like PostgreSQL with
 * `standard_conforming_strings = on` (a backslash is plain text in '...'), the setting khazad forces;
 * a `--` comment ends at `\n` or `\r`; only `[ \t\n\r\f\v]` are blanks (a no-break or other Unicode space
 * starts or continues an identifier); words and dollar-quote tags follow scan.l (`ident_start`, `dolq_start`
 * `[A-Za-z\200-\377_]`): any non-ASCII character is a letter, since its UTF-8 bytes are all >= 0x80.
 */
export function tokenize(sql: string): Token[] {
	const tokens: Token[] = [];
	let index = 0;

	while (index < sql.length) {
		const next = readToken(sql, index);

		if (next.token) tokens.push(next.token);

		index = next.end;
	}

	return tokens;
}

interface ReadResult {
	token?: Token;
	end: number;
}

function readToken(sql: string, start: number): ReadResult {
	const char = sql.charAt(start);
	const pair = sql.slice(start, start + 2);

	if (SPACE.test(char)) return { end: start + 1 };

	if (pair === "--") return { end: endOfLine(sql, start) };

	if (pair === "/*") return { end: endOfBlockComment(sql, start) };

	if (char === "'") return token(sql, "string", start, endOfQuoted(sql, start, "'", false));

	if ((char === "E" || char === "e") && sql.charAt(start + 1) === "'")
		return token(sql, "string", start, endOfQuoted(sql, start + 1, "'", true));

	if (char === '"') return token(sql, "identifier", start, endOfQuoted(sql, start, '"', false));

	if (char === "$") return readDollar(sql, start);

	if (char === ";") return token(sql, "semicolon", start, start + 1);

	if (WORD_START.test(char)) return token(sql, "word", start, endOfWord(sql, start));

	return token(sql, "symbol", start, start + 1);
}

function token(sql: string, kind: TokenKind, start: number, end: number): ReadResult {
	return { token: { kind, text: sql.slice(start, end), start, end }, end };
}

function endOfLine(sql: string, start: number): number {
	const newline = sql.slice(start).search(/[\n\r]/);

	return newline === -1 ? sql.length : start + newline + 1;
}

function endOfBlockComment(sql: string, start: number): number {
	let depth = 0;
	let index = start;

	while (index < sql.length) {
		const pair = sql.slice(index, index + 2);

		if (pair === "/*") depth += 1;

		if (pair === "*/") depth -= 1;

		if (pair === "/*" || pair === "*/") index += 2;
		else index += 1;

		if (depth === 0) return index;
	}

	return sql.length;
}

function endOfQuoted(sql: string, start: number, quote: string, backslashEscapes: boolean): number {
	let index = start + 1;

	while (index < sql.length) {
		const char = sql.charAt(index);

		if (backslashEscapes && char === "\\") {
			index += 2;
			continue;
		}

		if (char === quote && sql.charAt(index + 1) === quote) {
			index += 2;
			continue;
		}

		if (char === quote) return index + 1;

		index += 1;
	}

	return sql.length;
}

function endOfWord(sql: string, start: number): number {
	let index = start + 1;

	while (index < sql.length && WORD_CHAR.test(sql.charAt(index))) index += 1;

	return index;
}

function readDollar(sql: string, start: number): ReadResult {
	if (DIGIT.test(sql.charAt(start + 1))) {
		let index = start + 1;

		while (DIGIT.test(sql.charAt(index))) index += 1;

		return token(sql, "param", start, index);
	}

	const tag = DOLLAR_TAG.exec(sql.slice(start));

	if (!tag) return token(sql, "symbol", start, start + 1);

	const delimiter = tag[0];
	const close = sql.indexOf(delimiter, start + delimiter.length);
	const end = close === -1 ? sql.length : close + delimiter.length;

	return token(sql, "string", start, end);
}

/**
 * Groups tokens into statements separated by top-level semicolons, dropping empty statements: a semicolon
 * inside parentheses (a multi-action `CREATE RULE`) or inside the `BEGIN ATOMIC ... END` body of
 * `CREATE [OR REPLACE] FUNCTION|PROCEDURE` does not end the statement. Only `BEGIN ATOMIC` at parenthesis
 * depth 0 opens a body; inside it `CASE` opens and `END` closes, also at depth 0; a word after `AS` or `.`
 * is a name (`AS begin`, `AS case`), never a keyword. Depths never go below 0. A wrong cut is still
 * refused by the server, since khazad sends user SQL one statement per extended-protocol query.
 * Contract: a trailing semicolon never produces an extra statement.
 */
export function splitStatements(tokens: Token[]): Token[][] {
	const statements: Token[][] = [];
	let current: Token[] = [];
	let parens = 0;
	let blocks = 0;

	for (const [index, item] of tokens.entries()) {
		if (item.kind === "semicolon" && parens === 0 && blocks === 0) {
			statements.push(current);
			current = [];
			continue;
		}

		current.push(item);
		parens = Math.max(0, parens + parenStep(item));

		if (parens === 0) blocks = Math.max(0, blocks + blockStep(current, blocks, tokens[index + 1]));
	}

	return [...statements, current].filter((statement) => statement.length > 0);
}

/** Parenthesis depth change of a token: 1 for `(`, -1 for `)`, else 0. */
export function parenStep(item: Token): number {
	if (item.kind !== "symbol") return 0;

	if (item.text === "(") return 1;

	return item.text === ")" ? -1 : 0;
}

function blockStep(statement: Token[], blocks: number, next: Token | undefined): number {
	const item = statement[statement.length - 1];
	const previous = statement[statement.length - 2];

	if (item?.kind !== "word" || namesWhatFollows(previous)) return 0;

	const word = item.text.toUpperCase();

	if (word === "BEGIN") return next?.text.toUpperCase() === "ATOMIC" && createsRoutine(statement) ? 1 : 0;

	if (blocks === 0) return 0;

	if (word === "CASE") return 1;

	return word === "END" ? -1 : 0;
}

function namesWhatFollows(previous: Token | undefined): boolean {
	return previous?.text === "." || (previous?.kind === "word" && previous.text.toUpperCase() === "AS");
}

function createsRoutine(statement: Token[]): boolean {
	const [first, second, third, fourth] = upperWords(statement.slice(0, 4));
	const routine = (word: string | undefined) => word === "FUNCTION" || word === "PROCEDURE";

	return first === "CREATE" && (routine(second) || (second === "OR" && third === "REPLACE" && routine(fourth)));
}

/**
 * Highest `$n` placeholder of a statement, 0 when it has none.
 * Used to check that `--params` provides exactly the values the query expects.
 */
export function maxParamIndex(tokens: Token[]): number {
	return tokens
		.filter((item) => item.kind === "param")
		.reduce((max, item) => Math.max(max, Number(item.text.slice(1))), 0);
}

/**
 * Uppercased words of a statement, in order: the vocabulary keyword rules work on.
 */
export function upperWords(tokens: Token[]): string[] {
	return tokens.filter((item) => item.kind === "word").map((item) => item.text.toUpperCase());
}

/**
 * Text of a single statement without its trailing semicolon and surrounding blanks,
 * ready to be embedded in `PREPARE ... AS` or a subquery.
 */
export function statementText(sql: string, statement: Token[]): string {
	const first = statement[0];
	const last = statement[statement.length - 1];

	if (!first || !last) return "";

	return sql.slice(first.start, last.end).trim();
}

/**
 * `"name"` with every `"` doubled: an identifier PostgreSQL reads back exactly, whatever its case or characters.
 */
export function quoteIdentifier(name: string): string {
	return `"${name.replaceAll('"', '""')}"`;
}

/**
 * Inverse of `quoteIdentifier` for a name as written in SQL or plan text: a quoted name loses its quotes
 * and doubled `"`, an unquoted one is returned as is (callers fold case when they need to).
 */
export function unquoteIdentifier(text: string): string {
	return text.startsWith('"') ? text.slice(1, -1).replaceAll('""', '"') : text;
}

/** `'value'` with every `'` doubled: a literal PostgreSQL reads back exactly with `standard_conforming_strings` on. */
export function quoteLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

/** True for a token that can name something: a bare word or a quoted identifier. */
export function isName(token: Token | undefined): token is Token {
	return token?.kind === "word" || token?.kind === "identifier";
}

/** The name a token stands for, as PostgreSQL folds it: quoted as written, unquoted in lower case. */
export function identifierName(token: Token): string {
	return token.kind === "identifier" ? unquoteIdentifier(token.text) : token.text.toLowerCase();
}

/** True when the token is one of the keywords, given uppercased; a quoted identifier never is. */
export function isWord(token: Token | undefined, ...words: string[]): boolean {
	return token?.kind === "word" && words.includes(token.text.toUpperCase());
}

/** 1-based line of an offset in a SQL text. */
export function lineAt(sql: string, offset: number): number {
	return sql.slice(0, offset).split("\n").length;
}

/** What a statement does to rows: `write` changes them, `lock` only locks them (`FOR UPDATE`, `FOR SHARE`), `read` neither. */
export type StatementEffect = "read" | "lock" | "write";

const DML_STARTS = new Set(["INSERT", "UPDATE", "DELETE", "MERGE"]);
const ROW_LOCKS = [["UPDATE"], ["SHARE"], ["NO", "KEY", "UPDATE"], ["KEY", "SHARE"]];

/**
 * The effect of one statement, read from its tokens: DML at its start or in a `WITH` item writes, a row lock
 * clause locks. A name such as `AS delete` is neither. Contract: a function that writes is not seen; khazad
 * runs a `read` in a READ ONLY transaction, so the server refuses it.
 */
export function statementEffect(statement: Token[]): StatementEffect {
	if (statement.some((_, index) => startsDml(statement, index))) return "write";

	return rowLocks(statement).length > 0 ? "lock" : "read";
}

const AFTER_LOCK = new Set([")", "FOR", "LIMIT", "OFFSET", "FETCH"]);

/**
 * The row lock clauses of a statement, uppercased, in order (`FOR UPDATE OF A SKIP LOCKED`): two statements
 * with the same list lock the same way on the rows they return.
 */
export function rowLocks(statement: Token[]): string[] {
	return statement.flatMap((_, index) => (startsRowLock(statement, index) ? [lockClause(statement, index)] : []));
}

function lockClause(statement: Token[], start: number): string {
	const words = statement.slice(start + 1).map((item) => item.text.toUpperCase());
	const end = words.findIndex((word) => AFTER_LOCK.has(word));

	return ["FOR", ...(end === -1 ? words : words.slice(0, end))].join(" ");
}

function startsDml(statement: Token[], index: number): boolean {
	const previous = statement[index - 1];
	const next = statement[index + 1];
	const opens = previous === undefined || previous.text === "(" || previous.text === ")";

	return opens && DML_STARTS.has(keywordAt(statement, index)) && (next?.kind === "word" || next?.kind === "identifier");
}

function startsRowLock(statement: Token[], index: number): boolean {
	if (keywordAt(statement, index) !== "FOR") return false;

	return ROW_LOCKS.some((lock) => lock.every((word, offset) => keywordAt(statement, index + 1 + offset) === word));
}

function keywordAt(statement: Token[], index: number): string {
	const item = statement[index];

	return item?.kind === "word" ? item.text.toUpperCase() : "";
}
