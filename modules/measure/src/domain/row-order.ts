import { keywordAt, nestingDepths, splitTopLevel, type TokenRange } from "@packages/kit/sql-cursor";
import { isWord, type Token, tokenize } from "@packages/kit/sql-text";

export interface Ordering {
	clause: string;
	keys: string[] | undefined;
	listEnd: number | undefined;
}

export interface OrderRun {
	starts: number[];
	ordered: string;
	rows: string;
}

export interface RowOrder {
	status: "pass" | "fail" | "inconclusive" | "nothing";
	reason: string;
}

interface ComparedOrders {
	first: OrderRun;
	again: OrderRun;
	candidate: OrderRun;
	sameClause: boolean;
}

const AFTER_ORDER = ["LIMIT", "OFFSET", "FETCH", "FOR"];
const AFTER_LIST = ["FROM", "WHERE", "GROUP", "HAVING", "WINDOW", "ORDER"];
const SET_OPERATORS = ["UNION", "INTERSECT", "EXCEPT"];
const DIRECTIONS = ["ASC", "DESC"];
const TIED = "the baseline's ORDER BY ties every row here, so another clause is not proved to give the same order";

export function orderingOf(sql: string): Ordering | undefined {
	const tokens = tokenize(sql);
	const at = orderByAt(tokens);

	if (at === undefined) return isWrapped(tokens) ? { clause: sql, keys: undefined, listEnd: undefined } : undefined;

	const end = endOr(tokens, keywordAt(tokens, at + 2, AFTER_ORDER));
	const items = splitTopLevel(tokens, { start: at + 2, end });
	const readable = !tokens.slice(at, end).some((token) => isWord(token, "USING"));

	return {
		clause: tokens
			.slice(at, end)
			.map(({ kind, text }) => (kind === "word" ? text.toUpperCase() : text))
			.join(" "),
		keys: readable ? items.map((item) => textOf(sql, tokens, withoutDirection(tokens, item))) : undefined,
		listEnd: selectListEnd(tokens, at),
	};
}

export function orderGap(before: string, after: string, write: boolean): string | undefined {
	const [asked, given] = [orderingOf(before), orderingOf(after)];

	if (!asked) return undefined;

	if (!given)
		return "the baseline orders its rows and the candidate has no ORDER BY of its own: PostgreSQL promises no order, even when the rows come in the right one here";

	return write && asked.clause !== given.clause
		? "the ORDER BY of the rows a write returns is not the same, and their order is not compared"
		: undefined;
}

export function sameClause(before: string, after: string): boolean {
	return orderingOf(before)?.clause === orderingOf(after)?.clause;
}

export function provedOrder({ first, again, candidate, sameClause: same }: ComparedOrders): RowOrder {
	if (first.ordered !== again.ordered || first.starts.join() !== again.starts.join())
		return { status: "inconclusive", reason: "the baseline does not return its rows in one order from run to run" };

	if (candidate.rows !== first.rows)
		return {
			status: "inconclusive",
			reason: "rows tied for the ORDER BY are cut by the LIMIT: they change by the run",
		};

	if (candidate.ordered !== first.ordered)
		return { status: "fail", reason: "the candidate returns the same rows in another order" };

	if (first.starts.length < 2 && !same) return { status: "nothing", reason: TIED };

	const apart = new Set(candidate.starts);

	return first.starts.every((start) => apart.has(start))
		? { status: "pass", reason: "in the order the ORDER BY asks for" }
		: {
				status: "inconclusive",
				reason: "the candidate's ORDER BY ties rows the baseline orders: the same order here is chance",
			};
}

export function unprovedOrder(order: RowOrder | undefined): string | undefined {
	return order?.status === "inconclusive" || order?.status === "nothing" ? `not proved: ${order.reason}` : undefined;
}

function orderByAt(tokens: Token[]): number | undefined {
	const depths = nestingDepths(tokens);
	const at = tokens.findLastIndex(
		(token, index) => depths[index] === 0 && isWord(token, "ORDER") && isWord(tokens[index + 1], "BY"),
	);

	return at === -1 ? undefined : at;
}

function isWrapped(tokens: Token[]): boolean {
	return tokens[0]?.text === "(" && tokens.some((token) => isWord(token, "ORDER"));
}

function selectListEnd(tokens: Token[], orderAt: number): number | undefined {
	const depths = nestingDepths(tokens);
	const outer = tokens.map((token, index) => (depths[index] === 0 && index < orderAt ? token : undefined));

	if (outer.some((token) => isWord(token, ...SET_OPERATORS))) return undefined;

	const select = outer.findLastIndex((token) => isWord(token, "SELECT"));

	if (select === -1) return undefined;

	const end = outer.findIndex(
		(token, index) =>
			(index > select && isWord(token, ...AFTER_LIST) && !isPartOfItem(tokens, index)) || index === orderAt,
	);

	return tokens[end - 1]?.end;
}

function isPartOfItem(tokens: Token[], index: number): boolean {
	const previous = tokens[index - 1];

	return isWord(previous, "AS") || (isWord(previous, "DISTINCT") && isWord(tokens[index - 2], "IS", "NOT"));
}

function withoutDirection(tokens: Token[], { start, end }: TokenRange): TokenRange {
	const nulls = isWord(tokens[end - 1], "FIRST", "LAST") && isWord(tokens[end - 2], "NULLS") ? end - 2 : end;

	return { start, end: isWord(tokens[nulls - 1], ...DIRECTIONS) ? nulls - 1 : nulls };
}

function textOf(sql: string, tokens: Token[], { start, end }: TokenRange): string {
	return sql.slice(tokens[start]?.start ?? 0, tokens[end - 1]?.end ?? 0);
}

function endOr(tokens: Token[], index: number): number {
	return index === -1 ? tokens.length : index;
}
