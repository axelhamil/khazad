import { describeError } from "@packages/kit/errors";
import { identifierName, isName, tokenize } from "@packages/kit/sql-text";
import { str } from "@packages/kit/values";
import type { Session, Tx } from "@packages/pg/connection";
import {
	type Ordering,
	type OrderRun,
	orderingOf,
	provedOrder,
	type RowOrder,
	sameClause,
} from "../domain/row-order.ts";
import { inMeasuredCatalog, inSavepoint, type MeasureInput, withPrepared } from "./measure.ts";

const SAVEPOINT = "khazad_order";

interface OrderedQuery {
	text: string;
	columns: string[];
	keys: string[];
}

export async function compareRowOrder(
	session: Session,
	baseline: MeasureInput,
	candidate: MeasureInput,
): Promise<RowOrder> {
	try {
		const [first, again] = await inMeasuredCatalog(session, baseline, async (tx) => {
			const run = await orderRunner(tx, baseline);
			const once = await run();

			return [once, await run(once.starts)] as const;
		});
		const after = await inMeasuredCatalog(session, candidate, async (tx) =>
			(await orderRunner(tx, candidate))(first.starts),
		);

		return provedOrder({
			first,
			again,
			candidate: after,
			sameClause: sameClause(baseline.query.text, candidate.query.text),
		});
	} catch (error) {
		return { status: "inconclusive", reason: `the order of the rows could not be compared: ${describeError(error)}` };
	}
}

async function orderRunner(tx: Tx, input: MeasureInput): Promise<(blocks?: number[]) => Promise<OrderRun>> {
	const query = await orderedQuery(tx, input);

	return async (blocks) => {
		const [row] = await inSavepoint(tx, SAVEPOINT, () => runPrepared(tx, input, orderSql(query, blocks), tx.rows));

		if (!row) throw new Error("the order query returned no row");

		return { starts: positions(str(row, "starts")), ordered: str(row, "ordered"), rows: str(row, "digest") };
	};
}

async function orderedQuery(tx: Tx, input: MeasureInput): Promise<OrderedQuery> {
	const { text } = input.query;
	const ordering = orderingOf(text);
	const { columns: names } = await runPrepared(tx, input, `SELECT * FROM (${text}) AS shape LIMIT 0`, tx.texts);
	const columns = names.map((_, index) => `c${index + 1}`);
	const hidden: string[] = [];
	const keys = (ordering?.keys ?? unreadable(text)).map((key) => {
		const output = outputPosition(key, names);

		if (output !== undefined) return columns[output - 1] ?? unreadable(text);

		hidden.push(key);

		return `k${hidden.length}`;
	});

	return {
		text: withHiddenKeys(text, ordering, hidden),
		columns: [...columns, ...hidden.map((_, index) => `k${index + 1}`)],
		keys,
	};
}

function outputPosition(key: string, names: string[]): number | undefined {
	if (/^\d+$/.test(key)) return Number(key);

	const [name, ...others] = tokenize(key);
	const position = others.length === 0 && isName(name) ? names.indexOf(identifierName(name)) : -1;

	return position === -1 ? undefined : position + 1;
}

function withHiddenKeys(text: string, ordering: Ordering | undefined, hidden: string[]): string {
	if (hidden.length === 0) return text;

	const end = ordering?.listEnd ?? unreadable(text);

	return `${text.slice(0, end)}, ${hidden.map((key) => `(${key})`).join(", ")}${text.slice(end)}`;
}

function unreadable(text: string): never {
	throw new Error(`khazad cannot read the ORDER BY of "${text.slice(0, 80)}"`);
}

function orderSql({ text, columns, keys }: OrderedQuery, blocks: number[] | undefined): string {
	const starts = keys.map((key) => `${key} IS DISTINCT FROM pg_catalog.lag(${key}) OVER (ORDER BY position)`);
	const block = blocks
		? `pg_catalog.width_bucket(position, '{${blocks.join(",")}}'::int8[])`
		: "pg_catalog.count(*) FILTER (WHERE starts) OVER (ORDER BY position)";
	const returned = columns.filter((name) => name.startsWith("c"));

	return `
	WITH numbered AS (
	  SELECT pg_catalog.row_number() OVER () AS position, result.* FROM (${text}) AS result(${columns.join(", ")})
	), marked AS (
	  SELECT position, ROW(${returned.join(", ")})::text AS content, position = 1 OR ${starts.join(" OR ")} AS starts FROM numbered
	), placed AS (
	  SELECT content, ${block} AS block FROM marked
	), digests AS (
	  SELECT block, pg_catalog.sum(pg_catalog.hashtextextended(content, 0)::numeric) AS digest FROM placed GROUP BY block
	)
	SELECT (SELECT coalesce(pg_catalog.array_agg(position ORDER BY position), '{}') FROM marked WHERE starts)::text AS starts,
	       coalesce(pg_catalog.md5(pg_catalog.string_agg(digest::text, ',' ORDER BY block)), '') AS ordered,
	       coalesce(pg_catalog.sum(digest), 0)::text AS digest
	FROM digests`;
}

function runPrepared<T>(
	tx: Tx,
	{ query, params }: MeasureInput,
	text: string,
	run: (execute: string) => Promise<T>,
): Promise<T> {
	return withPrepared(tx, { ...query, text }, params, run);
}

function positions(array: string): number[] {
	return array
		.slice(1, -1)
		.split(",")
		.filter((position) => position !== "")
		.map(Number);
}
