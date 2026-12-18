import { outputSchemas } from "@packages/contract/outputs";
import { type Command, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { age, int, ms, truncate } from "@packages/kit/format";
import { type JsonObject, num, optNum, optStr, str } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";
import { sqlCommentTags } from "../domain/sql-comment-tags.ts";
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
	help: [
		"  --limit N        rows to show (default 10)",
		"  --order KEY      total (default), mean, read or calls",
		"  khazad's own     left out: every statement khazad sends ends with /* khazad */ (its reads, setups, PREPARE)",
		"  tags             opt-in: a query ending with a sqlcommenter comment (Drizzle .comment({ caller: 'repo.method' }),",
		"                   static values only, else entries split) gets its decoded tags, to map the row back to the code",
	].join("\n"),
	run: async (context) => {
		const limit = Number(stringOption(context.values, "limit"));
		const orderKey = stringOption(context.values, "order") ?? "";
		const orderColumn = ORDERS[orderKey];

		if (!orderColumn) throw new UsageError(`--order expects total, mean, read or calls (got "${orderKey}").`);

		if (!Number.isInteger(limit) || limit < 1) throw new UsageError("--limit expects a positive integer.");

		const read = await (await context.connect()).transaction("read", (tx) => readStatements(tx, orderColumn, limit));
		const data = { ...read, rows: read.rows.map(withTags) };

		return { text: statementsText(data, context.ui), json: outputSchemas.statements.parse(data) };
	},
};

function withTags(row: JsonObject): JsonObject {
	const tags = sqlCommentTags(optStr(row, "query") ?? "");

	return tags ? { ...row, tags } : row;
}

function tagsText(row: JsonObject): string {
	const tags = sqlCommentTags(optStr(row, "query") ?? "");

	if (!tags) return "";

	return `[${Object.entries(tags)
		.map(([key, value]) => `${key}=${value}`)
		.join(",")}] `;
}

function statementsText(data: StatementsData, ui: Ui): string {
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
		truncate(`${tagsText(row)}${str(row, "query")}`, QUERY_WIDTH),
	]);

	return `${ui.tone(`counters since ${since}`, "muted")}\n${ui.table(["calls", "total", "mean", "max", "rows/call", "hit", "read", "temp", "query"], rows)}`;
}
