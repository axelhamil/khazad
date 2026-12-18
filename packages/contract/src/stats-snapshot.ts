import { z } from "zod";

/** Version of the snapshot file format; a renamed, retyped or removed key bumps it. */
export const STATS_SNAPSHOT_VERSION = 1;

const McvSchema = z.strictObject({
	freqs: z.array(z.number().min(0).max(1)).describe("frequency of each most common value, descending"),
	values: z
		.array(z.string())
		.optional()
		.describe("the most common values themselves, real rows content: present only with --with-mcv"),
});

const ColumnSnapshotSchema = z.strictObject({
	name: z.string().min(1),
	type: z.string().min(1).describe("format_type of the column, as PostgreSQL prints it"),
	notNull: z.boolean(),
	nullFrac: z.number().min(0).max(1),
	nDistinct: z.number().describe("pg_stats.n_distinct: a count, or minus the fraction of rows when negative"),
	correlation: z.number().min(-1).max(1),
	mcv: McvSchema.nullable(),
});

const ForeignKeySnapshotSchema = z.strictObject({
	columns: z.array(z.string().min(1)).min(1),
	refSchema: z.string().min(1),
	refTable: z.string().min(1),
	refColumns: z.array(z.string().min(1)).min(1),
});

const TableSnapshotSchema = z.strictObject({
	schema: z.string().min(1),
	name: z.string().min(1),
	rows: z.number().describe("pg_class.reltuples, -1 when the table was never analyzed"),
	columns: z.array(ColumnSnapshotSchema),
	foreignKeys: z.array(ForeignKeySnapshotSchema),
});

/**
 * Schema of a statistics snapshot (`khazad stats --snapshot`): planner numbers of the tables, never rows.
 * Contract: the only row content it can hold is `mcv.values`, written only when the snapshot was taken
 * with `--with-mcv` (`withMcv` true); keys are public, frozen by `STATS_SNAPSHOT_VERSION`.
 */
export const StatsSnapshotSchema = z.strictObject({
	snapshotVersion: z.literal(STATS_SNAPSHOT_VERSION),
	withMcv: z.boolean().describe("true when most common values are included: personal data may be in the file"),
	tables: z.array(TableSnapshotSchema),
});

/** A validated statistics snapshot. */
export type StatsSnapshot = z.infer<typeof StatsSnapshotSchema>;
