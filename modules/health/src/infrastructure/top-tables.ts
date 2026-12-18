import type { JsonObject } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";

export const TOP_TABLES = 15;

export async function readTopTables(tx: Tx): Promise<JsonObject[]> {
	return tx.rows(
		`SELECT s.schemaname || '.' || s.relname AS table_name,
		        pg_total_relation_size(s.relid)::float8 AS total_bytes,
		        c.reltuples::float8 AS reltuples,
		        c.relpages::float8 AS pages,
		        CASE WHEN s.n_live_tup + s.n_dead_tup > 0 THEN s.n_dead_tup::float8 / (s.n_live_tup + s.n_dead_tup) END AS dead_ratio,
		        extract(epoch FROM now() - greatest(s.last_analyze, s.last_autoanalyze))::float8 AS analyze_age,
		        extract(epoch FROM now() - greatest(s.last_vacuum, s.last_autovacuum))::float8 AS vacuum_age,
		        CASE WHEN s.n_tup_upd > 0 THEN s.n_tup_hot_upd::float8 / s.n_tup_upd END AS hot_ratio,
		        s.seq_scan::float8 AS seq_scan,
		        coalesce(s.idx_scan, 0)::float8 AS idx_scan
		 FROM pg_stat_user_tables s
		 JOIN pg_class c ON c.oid = s.relid
		 ORDER BY pg_total_relation_size(s.relid) DESC, table_name
		 LIMIT ${TOP_TABLES}`,
	);
}
