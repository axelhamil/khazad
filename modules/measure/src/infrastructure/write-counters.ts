import { num, str } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";
import { effectsBetween, type RelationCounters, type WriteEffects } from "../domain/write-effects.ts";

const FIRST_USER_OID = 16_384;
const KINDS: Record<string, RelationCounters["kind"]> = { i: "index", t: "toast" };
const COUNTERS_SQL = `
	SELECT * FROM (
	  SELECT c.oid::int8::float8 AS oid, format('%I.%I', n.nspname, c.relname) AS relation, c.relkind::text AS kind,
	         pg_stat_get_xact_tuples_inserted(c.oid)::float8 AS inserted,
	         pg_stat_get_xact_tuples_updated(c.oid)::float8 AS updated,
	         pg_stat_get_xact_tuples_deleted(c.oid)::float8 AS deleted,
	         pg_stat_get_xact_tuples_hot_updated(c.oid)::float8 AS hot_updated,
	         pg_stat_get_xact_blocks_fetched(c.oid)::float8 AS blocks,
	         pg_stat_get_xact_numscans(c.oid)::float8 AS scans
	  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
	  WHERE c.oid >= ${FIRST_USER_OID} AND c.relkind IN ('r', 'i', 't')
	) s WHERE blocks + inserted + updated + deleted + scans > 0`;

export async function withEffects<T>(tx: Tx, work: () => Promise<T>): Promise<{ result: T; effects: WriteEffects }> {
	const before = await readCounters(tx);
	const result = await work();

	return { result, effects: effectsBetween(before, await readCounters(tx)) };
}

async function readCounters(tx: Tx): Promise<RelationCounters[]> {
	const rows = await tx.rows(COUNTERS_SQL);

	return rows.map((row) => ({
		oid: num(row, "oid"),
		relation: str(row, "relation"),
		kind: KINDS[str(row, "kind")] ?? "table",
		inserted: num(row, "inserted"),
		updated: num(row, "updated"),
		deleted: num(row, "deleted"),
		hotUpdated: num(row, "hot_updated"),
		blocks: num(row, "blocks"),
		scans: num(row, "scans"),
	}));
}
