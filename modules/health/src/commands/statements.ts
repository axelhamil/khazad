import { outputSchemas } from "@packages/contract/outputs";
import { type Command, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { age, int, ms, table, truncate } from "@packages/kit/format";
import { num, optNum, str } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import { readStatements, type StatementsData } from "../infrastructure/statements.ts";

const ORDERS: Record<string, string> = {
	total: "total_exec_time",
	mean: "mean_exec_time",
	read: "shared_blks_read",
	calls: "calls",
};

const QUERY_WIDTH = 120;

export const statementsCommand: Command<Session> = {
	name: "statements",
	usage: "statements [--limit 10] [--order total|mean|read|calls]",
	summary: "top of pg_stat_statements for the current database, with the counters age",
	options: {
		limit: { type: "string", default: "10" },
		order: { type: "string", default: "total" },
	},
	help: "  --limit N        rows to show (default 10)\n  --order KEY      total (default), mean, read or calls",
	run: async (context) => {
		const limit = Number(stringOption(context.values, "limit"));
		const orderKey = stringOption(context.values, "order") ?? "";
		const orderColumn = ORDERS[orderKey];

		if (!orderColumn) throw new UsageError(`--order expects total, mean, read or calls (got "${orderKey}").`);

		if (!Number.isInteger(limit) || limit < 1) throw new UsageError("--limit expects a positive integer.");

		const data = await (await context.connect()).transaction("read", (tx) => readStatements(tx, orderColumn, limit));

		return { text: statementsText(data), json: outputSchemas.statements.parse(data) };
	},
};

function statementsText(data: StatementsData): string {
	if (!data.available) return data.message;

	const since =
		data.resetAgeSeconds === undefined ? "unknown (pg_stat_statements_info needs 14+)" : age(data.resetAgeSeconds);
	const rows = data.rows.map((row) => [
		int(num(row, "calls")),
		ms(num(row, "total_ms")),
		ms(num(row, "mean_ms")),
		ms(num(row, "max_ms")),
		(optNum(row, "rows_per_call") ?? 0).toFixed(1),
		int(num(row, "shared_hit")),
		int(num(row, "shared_read")),
		int(num(row, "temp_blocks")),
		truncate(str(row, "query"), QUERY_WIDTH),
	]);

	return `counters since ${since}\n${table(["calls", "total", "mean", "max", "rows/call", "hit", "read", "temp", "query"], rows)}`;
}
