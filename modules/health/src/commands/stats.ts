import { outputSchemas } from "@packages/contract/outputs";
import { type Command, csvOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { bytes, int, section, table, truncate } from "@packages/kit/format";
import { type JsonObject, num, numList, optNum, str, strList } from "@packages/kit/values";
import type { TableIndex } from "@packages/pg/catalog";
import type { Session } from "@packages/pg/connection";
import { readTableStats, type TableStats } from "../infrastructure/table-stats.ts";

const VALUE_WIDTH = 24;

export const statsCommand: Command<Session> = {
	name: "stats",
	usage: "stats <table> [--columns a,b]",
	summary: "indexes and planner statistics of a table, to pick realistic parameters and spot skew",
	options: { columns: { type: "string", multiple: true } },
	help: "  --columns a,b  limit column statistics to these columns",
	run: async (context) => {
		const tableName = context.positionals[0];

		if (!tableName) throw new UsageError("stats needs a table name: khazad stats orders [--columns tenant_id,status]");

		const columns = csvOption(context.values, "columns");
		const stats = await (await context.connect()).transaction("read", (tx) => readTableStats(tx, tableName, columns));

		return { text: statsText(stats), json: outputSchemas.stats.parse(statsJson(stats)) };
	},
};

function statsJson(stats: TableStats) {
	return {
		...stats,
		indexes: stats.indexes.map((index) => ({
			name: index.name,
			definition: index.definition,
			size: index.sizeBytes,
			idx_scan: index.idxScan,
			valid: index.valid,
			is_unique: index.unique,
			predicate: index.predicate ?? null,
		})),
	};
}

function statsText(stats: TableStats): string {
	const header = `${stats.table}: ${int(num(stats.rows, "reltuples"))} rows (reltuples), ${int(num(stats.rows, "pages"))} pages, ${bytes(num(stats.rows, "total_bytes"))} total`;
	const noStats =
		stats.columns.length === 0
			? "no pg_stats rows: run ANALYZE (or --analyze in explain) first"
			: columnsText(stats.columns);

	return [
		header,
		section("Indexes", indexesText(stats.indexes)),
		section("Columns (pg_stats)", noStats),
		section("Extended statistics", stats.extended.map((row) => `- ${str(row, "definition")}`).join("\n") || "none"),
	].join("\n");
}

function indexesText(indexes: TableIndex[]): string {
	if (indexes.length === 0) return "none";

	return table(
		["index", "size", "idx_scan", "valid", "unique", "partial", "definition"],
		indexes.map((index) => [
			index.name,
			bytes(index.sizeBytes),
			int(index.idxScan),
			index.valid ? "yes" : "NO",
			index.unique ? "yes" : "no",
			index.predicate ?? "-",
			truncate(index.definition, 100),
		]),
	);
}

function columnsText(columns: JsonObject[]): string {
	return table(
		["column", "null_frac", "n_distinct", "correlation", "avg_width", "most common values (freq)"],
		columns.map((row) => [
			str(row, "column_name"),
			(optNum(row, "null_frac") ?? 0).toFixed(3),
			distinctText(optNum(row, "n_distinct")),
			(optNum(row, "correlation") ?? 0).toFixed(3),
			int(num(row, "avg_width")),
			mostCommon(row),
		]),
	);
}

function distinctText(value: number | undefined): string {
	if (value === undefined) return "-";

	return value < 0 ? `${(-value * 100).toFixed(1)} % of rows` : int(value);
}

function mostCommon(row: JsonObject): string {
	const values = strList(row, "mcv");
	const freqs = numList(row, "mcf");

	if (values.length === 0) return "-";

	return values
		.map((value, index) => `${truncate(value, VALUE_WIDTH)} (${((freqs[index] ?? 0) * 100).toFixed(1)} %)`)
		.join(", ");
}
