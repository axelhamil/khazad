import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, flagOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import { readStatsSnapshot } from "@packages/pg/stats-snapshot";
import { readSnapshotFile } from "../infrastructure/snapshot-file.ts";
import { buildSeedScript, SEED_GENERATOR_VERSION, type SnapshotTable } from "../services/seed-script.ts";

const CURRENT = "current";
const DEFAULT_SEED = "khazad";

/**
 * `khazad seed --from-stats FILE|current`: the SQL that fills a database with data shaped like a statistics
 * snapshot. It only prints or writes the script; run it with `--setup` (rolled back) or any SQL client.
 */
export const seedCommand: Command<Session> = {
	name: "seed",
	usage: "seed --from-stats <snapshot.json|current> [table...] [--scale N] [--seed S] [--with-mcv] [--out FILE]",
	summary: "SQL that fills tables with data shaped like a pg_stats snapshot, deterministic per seed",
	options: {
		"from-stats": { type: "string" },
		scale: { type: "string" },
		seed: { type: "string" },
		"with-mcv": { type: "boolean" },
		out: { type: "string" },
	},
	help: [
		"  --from-stats SRC  snapshot file written by `khazad stats --snapshot`, or `current` to read pg_stats of the database",
		"                    (config seed.source); with `current`, positional tables limit the snapshot",
		"  --scale N         row count multiplier of every table (default 1; config seed.scale)",
		"  --seed S          seed of the generator (default khazad; config seed.seed): same seed, snapshot and scale give the",
		"                    same script and the same rows, within one generator version (printed in the script header)",
		"  --with-mcv        `current` only: also read the most common values, which are row content (default: frequencies only)",
		"  --out FILE        write the script there instead of printing it",
		"  khazad never inserts: apply the script with `explain --setup seed.sql` (rolled back) or a SQL client on a local database;",
		"  tables must exist already, parents are filled before children, identity columns are overridden, sequences are not advanced,",
		"  a table without a row estimate (never analyzed) is skipped, a column of an unsupported type keeps its default",
	].join("\n"),
	run: async (context) => {
		const source = stringOption(context.values, "from-stats");

		if (!source) throw new UsageError("seed needs --from-stats <snapshot.json|current>.");

		const seed = stringOption(context.values, "seed") ?? DEFAULT_SEED;
		const scale = scaleOf(stringOption(context.values, "scale"));
		const tables = await snapshotTables(source, context);
		const built = buildSeedScript({ tables, seed, scale });
		const out = stringOption(context.values, "out");

		if (out) writeFileSync(resolve(context.cwd, out), built.script);

		const json = {
			source,
			seed,
			scale,
			generator: SEED_GENERATOR_VERSION,
			tables: built.tables,
			warnings: built.warnings,
			out: out ?? null,
			script: built.script,
		} satisfies CommandResult<"seed">;

		return { text: seedText(json), json };
	},
};

function scaleOf(raw: string | undefined): number {
	if (raw === undefined) return 1;

	const scale = Number(raw);

	if (!Number.isFinite(scale) || scale <= 0) throw new UsageError(`--scale takes a positive number, got "${raw}".`);

	return scale;
}

async function snapshotTables(source: string, context: CommandContext<Session>): Promise<SnapshotTable[]> {
	if (source !== CURRENT) return readSnapshotFile(source, context.cwd).tables;

	const withMcv = flagOption(context.values, "with-mcv");
	const session = await context.connect();

	return session.transaction("read", (tx) => readStatsSnapshot(tx, context.positionals, withMcv));
}

function seedText(result: CommandResult<"seed">): string {
	if (!result.out) return result.script;

	const lines = result.tables.map((entry) => `  ${entry.table}: ${entry.rows} rows`);

	return [
		...result.warnings.map((warning) => `warning: ${warning}`),
		`seed script written to ${result.out} (generator ${result.generator}, seed ${result.seed}, scale ${result.scale}):`,
		...lines,
	].join("\n");
}
