import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { outputSchemas } from "@packages/contract/outputs";
import { STATS_SNAPSHOT_VERSION, StatsSnapshotSchema } from "@packages/contract/stats-snapshot";
import { type Command, type CommandContext, csvOption, flagOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { bytes, int, truncate } from "@packages/kit/format";
import { type JsonObject, num, numList, optNum, str, strList } from "@packages/kit/values";
import type { TableIndex } from "@packages/pg/catalog";
import type { Session } from "@packages/pg/connection";
import { readStatsSnapshot } from "@packages/pg/stats-snapshot";
import type { Ui } from "@packages/tui/ui";
import { readTableStats, type TableStats } from "../infrastructure/table-stats.ts";

const VALUE_WIDTH = 24;

export const statsCommand: Command<Session> = {
	name: "stats",
	usage: "stats <table> [--columns a,b] | stats --snapshot [table...] [--with-mcv] [--out FILE]",
	summary:
		"indexes and planner statistics of a table, to pick realistic parameters and spot skew; or a snapshot of them",
	options: {
		columns: { type: "string", multiple: true },
		snapshot: { type: "boolean" },
		"with-mcv": { type: "boolean" },
		out: { type: "string" },
	},
	help: [
		"  --columns a,b  limit column statistics to these columns",
		"  --snapshot     planner numbers of the listed tables (default: every user table) as JSON for `khazad seed --from-stats`:",
		"                 row estimate, null fraction, n_distinct, correlation, most common value frequencies, foreign keys; never a row",
		"  --with-mcv     snapshot only: also include the most common values themselves, which are row content and may be personal",
		"                 data (the file says so with withMcv: true); off by default",
		"  --out FILE     snapshot only: write the snapshot there (text output then reports it) instead of printing it",
	].join("\n"),
	run: async (context) => {
		if (flagOption(context.values, "snapshot")) return snapshotRun(context);

		const tableName = context.positionals[0];

		if (!tableName) throw new UsageError("stats needs a table name: khazad stats orders [--columns tenant_id,status]");

		const columns = csvOption(context.values, "columns");
		const stats = await (await context.connect()).transaction("read", (tx) => readTableStats(tx, tableName, columns));

		return { text: statsText(stats, context.ui), json: outputSchemas.stats.parse(statsJson(stats)) };
	},
};

async function snapshotRun(context: CommandContext<Session>) {
	const withMcv = flagOption(context.values, "with-mcv");
	const session = await context.connect();
	const tables = await session.transaction("read", (tx) => readStatsSnapshot(tx, context.positionals, withMcv));
	const snapshot = StatsSnapshotSchema.parse({ snapshotVersion: STATS_SNAPSHOT_VERSION, withMcv, tables });
	const json = JSON.stringify(snapshot, null, 2);
	const out = stringOption(context.values, "out");

	if (!out) return { text: json, json: snapshot };

	writeFileSync(resolve(context.cwd, out), `${json}\n`);

	return {
		text: `snapshot of ${tables.length} tables written to ${out}${withMcv ? " (with most common values)" : ""}`,
		json: snapshot,
	};
}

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

function statsText(stats: TableStats, ui: Ui): string {
	const header = `${stats.table}: ${int(num(stats.rows, "reltuples"))} rows (reltuples), ${int(num(stats.rows, "pages"))} pages, ${bytes(num(stats.rows, "total_bytes"))} total`;
	const noStats =
		stats.columns.length === 0
			? "no pg_stats rows: run ANALYZE (or --analyze in explain) first"
			: columnsText(stats.columns, ui);

	return [
		header,
		ui.section("Indexes", indexesText(stats.indexes, ui)),
		ui.section("Columns (pg_stats)", noStats),
		ui.section("Extended statistics", stats.extended.map((row) => `- ${str(row, "definition")}`).join("\n") || "none"),
	].join("\n");
}

function indexesText(indexes: TableIndex[], ui: Ui): string {
	if (indexes.length === 0) return "none";

	return ui.table(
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

function columnsText(columns: JsonObject[], ui: Ui): string {
	return ui.table(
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
