import { bool, num, str } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";
import {
	effectsBetween,
	type HeldLock,
	type RelationCounters,
	unseenWrites,
	type WriteEffects,
} from "../domain/write-effects.ts";

const FIRST_USER_OID = 16_384;
const KINDS: Record<string, RelationCounters["kind"]> = { i: "index", t: "toast" };
const COUNTERS_SQL = `
	SELECT * FROM (
	  SELECT c.oid::int8::float8 AS oid, pg_catalog.format('%I.%I', n.nspname, c.relname) AS relation, c.relkind::text AS kind,
	         pg_catalog.pg_stat_get_xact_tuples_inserted(c.oid)::float8 AS inserted,
	         pg_catalog.pg_stat_get_xact_tuples_updated(c.oid)::float8 AS updated,
	         pg_catalog.pg_stat_get_xact_tuples_deleted(c.oid)::float8 AS deleted,
	         pg_catalog.pg_stat_get_xact_tuples_hot_updated(c.oid)::float8 AS hot_updated,
	         pg_catalog.pg_stat_get_xact_blocks_fetched(c.oid)::float8 AS blocks,
	         pg_catalog.pg_stat_get_xact_numscans(c.oid)::float8 AS scans
	  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	  WHERE c.oid >= ${FIRST_USER_OID} AND c.relkind IN ('r', 'i', 't')
	) s WHERE blocks + inserted + updated + deleted + scans > 0`;

const LOCKS_SQL = `
	SELECT DISTINCT pg_catalog.format('%I.%I', n.nspname, c.relname) AS relation,
	       coalesce(pg_catalog.pg_relation_filenode(c.oid), 0)::int8::float8 AS storage,
	       l.mode = 'AccessExclusiveLock' AS capturable
	FROM pg_catalog.pg_locks l
	JOIN pg_catalog.pg_class c ON c.oid = l.relation
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	WHERE l.pid = pg_catalog.pg_backend_pid() AND l.locktype = 'relation' AND c.oid >= ${FIRST_USER_OID}
	  AND (l.mode = 'AccessExclusiveLock' AND c.relkind IN ('r', 'p', 'm')
	       OR l.mode IN ('RowExclusiveLock', 'ExclusiveLock') AND c.relkind IN ('f', 'm'))`;

export async function withEffects<T>(tx: Tx, work: () => Promise<T>): Promise<{ result: T; effects: WriteEffects }> {
	const locks = await readLocks(tx);
	const before = await readCounters(tx);
	const result = await work();
	const effects = effectsBetween(before, await readCounters(tx));

	return { result, effects: { ...effects, unseen: unseenWrites(locks, await readLocks(tx)) } };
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

async function readLocks(tx: Tx): Promise<HeldLock[]> {
	const rows = await tx.rows(LOCKS_SQL);

	return rows.map((row) => ({
		relation: str(row, "relation"),
		storage: num(row, "storage"),
		capturable: bool(row, "capturable"),
	}));
}
