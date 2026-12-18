import { identifierName, isName, isWord, type Token, tokenize } from "@packages/kit/sql-text";
import { matchAt, type ParamMatch, rowLockAt, tableAliases } from "./param-matching.ts";
import { readTable, type TableRef } from "./sql-names.ts";

type KeyRule = "fresh" | "existing" | "existing then fresh";

export interface WrittenParam {
	table: TableRef;
	column?: string;
	position?: number;
	tuple: number;
	bare: boolean;
	keys: KeyRule;
}

export interface TargetRow {
	table: TableRef;
	deletes: boolean;
	params: { match: ParamMatch; nth: number }[];
}

interface Range {
	start: number;
	end: number;
}

interface WriteScope extends Range {
	verb: "INSERT" | "UPDATE" | "DELETE" | "MERGE";
	table: TableRef;
	alias: string;
	depth: number;
}

interface Source {
	tokens: Token[];
	depths: number[];
}

type Assign = (range: Range, column: Pick<WrittenParam, "column" | "position">, tuple: number, keys: KeyRule) => void;

const SET_END = ["FROM", "WHERE", "RETURNING", "WHEN"];
const SELECT_LIST_END = ["FROM", "WHERE", "GROUP", "HAVING", "ORDER", "LIMIT", "UNION", "RETURNING", "ON"];
const VALUES_END = ["ON", "RETURNING", "WHEN"];
const SUBQUERIES = ["SELECT", "VALUES", "WITH"];
const STATEMENTS = [...SUBQUERIES, "INSERT", "UPDATE", "DELETE", "MERGE"];
const CAST = /^:|^[^-+*/|%<>=:]+$/;
const ROW_EQUALITIES = new Set(["=", "IN", "= ANY"]);

export function writtenParams(sql: string): Map<number, WrittenParam> {
	const source = sourceOf(sql);
	const params = new Map<number, WrittenParam>();

	for (const scope of writeScopes(source)) {
		const assign: Assign = (range, column, tuple, keys) => {
			for (const param of paramsIn(source.tokens, range))
				if (!params.has(param))
					params.set(param, { table: scope.table, ...column, tuple, bare: isBare(source.tokens, range), keys });
		};

		readInsert(source, scope, assign);
		readAssignments(source, scope, assign);
		readValuesSources(source, scope, assign);
	}

	return params;
}

export function targetRows(sql: string): TargetRow[] {
	const source = sourceOf(sql);
	const written = writtenParams(sql);

	return writeScopes(source)
		.filter(({ verb }) => verb === "UPDATE" || verb === "DELETE")
		.map((scope) => ({
			table: scope.table,
			deletes: scope.verb === "DELETE",
			params: comparedWithTarget(source, scope).filter(({ match }) => !written.get(match.param)?.bare),
		}));
}

export function queryTables(sql: string): Map<number, Map<string, TableRef>> {
	const source = sourceOf(sql);
	const tables = new Map<number, Map<string, TableRef>>();

	if (writeScopes(source).length === 0) return tables;

	for (const [index, token] of source.tokens.entries()) {
		const param = Number(token.text.slice(1));

		if (token.kind === "param" && !tables.has(param)) tables.set(param, tablesAround(source, index));
	}

	return tables;
}

function tablesAround(source: Source, index: number): Map<string, TableRef> {
	const open = queryOpen(source, index, { start: -1, depth: 0 }, STATEMENTS);
	const end = open === undefined ? source.tokens.length : closingOf(source, open);
	const depth = open === undefined ? 0 : (source.depths[open] ?? 0) + 1;

	return tableAliases(
		source.tokens.filter(
			(_, position) => position > (open ?? -1) && position < end && source.depths[position] === depth,
		),
	);
}

function sourceOf(sql: string): Source {
	const tokens = tokenize(sql);
	const depths: number[] = [];
	let depth = 0;

	for (const token of tokens) {
		if (token.text === ")") depth -= 1;

		depths.push(depth);

		if (token.text === "(") depth += 1;
	}

	return { tokens, depths };
}

function writeScopes(source: Source): WriteScope[] {
	return source.tokens.flatMap((_, index) => scopeAt(source, index) ?? []);
}

function scopeAt({ tokens, depths }: Source, index: number): WriteScope | undefined {
	const verb = tokens[index];
	const named = isWord(verb, "UPDATE") && !rowLockAt(tokens, index) ? index + 1 : index + 2;
	const opens =
		(isWord(verb, "INSERT", "MERGE") && isWord(tokens[index + 1], "INTO")) ||
		(isWord(verb, "DELETE") && isWord(tokens[index + 1], "FROM")) ||
		named === index + 1;

	if (!opens) return undefined;

	const target = readTable(tokens, named);
	const depth = depths[index] ?? 0;
	const closed = depths.findIndex((other, position) => position > index && other < depth);

	if (!target) return undefined;

	return {
		verb: verbOf(verb),
		table: target.table,
		alias: target.alias,
		depth,
		start: target.next,
		end: closed === -1 ? tokens.length : closed,
	};
}

function verbOf(token: Token | undefined): WriteScope["verb"] {
	if (isWord(token, "INSERT")) return "INSERT";

	if (isWord(token, "UPDATE")) return "UPDATE";

	return isWord(token, "DELETE") ? "DELETE" : "MERGE";
}

function readInsert(source: Source, scope: WriteScope, assign: Assign): void {
	const { tokens } = source;
	const starts = scope.verb === "INSERT" ? [scope.start] : mergeInserts(source, scope);
	const upsert = scope.verb === "INSERT" && find(source, scope, scope.start, ["CONFLICT"]) < scope.end;
	const keys: KeyRule = upsert ? "existing then fresh" : "fresh";

	for (const start of starts) {
		const columns = columnList(source, start);
		const body = find(source, scope, columns?.next ?? start, ["VALUES", "SELECT"]);
		const target = (position: number) => (columns ? { column: columns.names[position] } : { position: position + 1 });
		const list = { start: body + 1, end: find(source, scope, body + 1, SELECT_LIST_END) };

		if (isWord(tokens[body], "SELECT"))
			for (const [position, item] of items(source, list, scope.depth).entries())
				assign(item, target(position), 0, keys);

		if (isWord(tokens[body], "VALUES"))
			for (const [tuple, values] of tuples(source, scope, body).entries())
				for (const [position, item] of values.entries()) assign(item, target(position), tuple, keys);
	}
}

function mergeInserts(source: Source, scope: WriteScope): number[] {
	if (scope.verb !== "MERGE") return [];

	return atDepth(source, scope)
		.filter((index) => isWord(source.tokens[index], "INSERT"))
		.map((index) => index + 1);
}

function readAssignments(source: Source, scope: WriteScope, assign: Assign): void {
	const { tokens } = source;

	for (const index of atDepth(source, scope)) {
		if (!isWord(tokens[index], "SET")) continue;

		const list = { start: index + 1, end: find(source, scope, index + 1, SET_END) };

		for (const item of items(source, list, scope.depth)) readAssignment(source, item, assign);
	}
}

function readAssignment(source: Source, { start, end }: Range, assign: Assign): void {
	const { tokens } = source;
	const columns = columnList(source, start);
	const equals = tokens.findIndex((token, index) => index >= (columns?.next ?? start) && token.text === "=");
	const first = tokens[start];

	if (equals === -1 || equals >= end) return;

	if (!columns) {
		if (isName(first)) assign({ start: equals + 1, end }, { column: identifierName(first) }, 0, "fresh");

		return;
	}

	const open = isWord(tokens[equals + 1], "ROW") ? equals + 2 : equals + 1;

	for (const [position, item] of insideOf(source, open).entries())
		assign(item, { column: columns.names[position] }, 0, "fresh");
}

function readValuesSources(source: Source, scope: WriteScope, assign: Assign): void {
	const { tokens } = source;
	const keys: KeyRule = scope.verb === "MERGE" ? "existing then fresh" : "existing";

	if (scope.verb === "INSERT") return;

	for (const index of atDepth(source, scope)) {
		if (tokens[index]?.text !== "(" || !isWord(tokens[index + 1], "VALUES")) continue;

		const close = closingOf(source, index);
		const alias = isWord(tokens[close + 1], "AS") ? close + 2 : close + 1;
		const columns = columnList(source, alias + 1);
		const inside = { ...scope, start: index + 1, end: close, depth: scope.depth + 1 };

		if (!columns) continue;

		for (const [tuple, values] of tuples(source, inside, index + 1).entries())
			for (const [position, item] of values.entries()) assign(item, { column: columns.names[position] }, tuple, keys);
	}
}

function comparedWithTarget(source: Source, scope: WriteScope): TargetRow["params"] {
	const seen = new Map<string, number>();
	const params: TargetRow["params"] = [];

	for (let index = scope.start; index < scope.end; index += 1) {
		const [match] = source.tokens[index]?.kind === "param" ? matchAt(source.tokens, index) : [];
		const qualifier = match?.column.qualifier ?? scope.alias;

		if (!match || !ROW_EQUALITIES.has(match.operator) || inSubquery(source, scope, index)) continue;

		if (qualifier !== scope.alias && qualifier !== scope.table.name) continue;

		const nth = seen.get(match.column.column) ?? 0;

		seen.set(match.column.column, nth + 1);
		params.push({ match, nth });
	}

	return params;
}

function inSubquery(source: Source, scope: WriteScope, index: number): boolean {
	return queryOpen(source, index, scope, SUBQUERIES) !== undefined;
}

function queryOpen(
	{ tokens, depths }: Source,
	index: number,
	within: Pick<WriteScope, "start" | "depth">,
	openers: string[],
): number | undefined {
	let depth = depths[index] ?? 0;

	for (let cursor = index; cursor > within.start && depth > within.depth; cursor -= 1) {
		if (tokens[cursor]?.text !== "(" || (depths[cursor] ?? 0) >= depth) continue;

		if (isWord(tokens[cursor + 1], ...openers)) return cursor;

		depth = depths[cursor] ?? 0;
	}

	return undefined;
}

function tuples(source: Source, scope: WriteScope, values: number): Range[][] {
	const list = { start: values + 1, end: find(source, scope, values + 1, VALUES_END) };

	return items(source, list, scope.depth).map(({ start }) => insideOf(source, start));
}

function insideOf(source: Source, open: number): Range[] {
	if (source.tokens[open]?.text !== "(") return [];

	return items(source, { start: open + 1, end: closingOf(source, open) }, (source.depths[open] ?? 0) + 1);
}

function items({ tokens, depths }: Source, { start, end }: Range, depth: number): Range[] {
	const ranges: Range[] = [];
	let from = start;

	for (let index = start; index < end; index += 1) {
		if (tokens[index]?.text !== "," || depths[index] !== depth) continue;

		ranges.push({ start: from, end: index });
		from = index + 1;
	}

	return from < end ? [...ranges, { start: from, end }] : ranges;
}

function columnList(source: Source, open: number): { names: string[]; next: number } | undefined {
	const { tokens } = source;

	if (tokens[open]?.text !== "(" || isWord(tokens[open + 1], ...SUBQUERIES)) return undefined;

	const names = insideOf(source, open).flatMap(({ start }) => {
		const token = tokens[start];

		return isName(token) ? [identifierName(token)] : [];
	});

	return { names, next: closingOf(source, open) + 1 };
}

function closingOf({ tokens, depths }: Source, open: number): number {
	const close = tokens.findIndex(
		(token, index) => index > open && token.text === ")" && depths[index] === depths[open],
	);

	return close === -1 ? tokens.length : close;
}

function find({ tokens, depths }: Source, scope: WriteScope, from: number, words: string[]): number {
	for (let index = from; index < scope.end; index += 1)
		if (depths[index] === scope.depth && isWord(tokens[index], ...words)) return index;

	return scope.end;
}

function atDepth({ depths }: Source, { start, end, depth }: WriteScope): number[] {
	return depths.flatMap((other, index) => (index >= start && index < end && other === depth ? [index] : []));
}

function paramsIn(tokens: Token[], { start, end }: Range): number[] {
	return tokens
		.slice(start, end)
		.filter(({ kind }) => kind === "param")
		.map(({ text }) => Number(text.slice(1)));
}

function isBare(tokens: Token[], { start, end }: Range): boolean {
	const [first, ...cast] = tokens.slice(start, end);

	return first?.kind === "param" && cast.every(({ kind, text }) => kind !== "param" && CAST.test(text));
}
