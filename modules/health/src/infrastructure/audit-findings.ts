import type { JsonObject } from "@packages/kit/values";
import { INDEX_COLUMNS, INDEX_FROM, REDUNDANT_SQL } from "@packages/pg/catalog";
import type { Tx } from "@packages/pg/connection";
import {
	CACHE_HIT_MIN_RATIO,
	CACHE_HIT_MIN_TABLE_BYTES,
	DEAD_TUPLE_MAX_RATIO,
	HOT_MIN_RATIO,
	HOT_MIN_UPDATES,
	SEQUENCE_MAX_USED_RATIO,
} from "../domain/audit-thresholds.ts";

export interface AuditFindings {
	countersSince: JsonObject;
	unused: JsonObject[];
	duplicates: JsonObject[];
	redundant: JsonObject[];
	invalid: JsonObject[];
	unindexedForeignKeys: JsonObject[];
	deadOrUnanalyzed: JsonObject[];
	lowCacheHit: JsonObject[];
	sequences: JsonObject[];
	lowHot: JsonObject[];
}

export async function readAuditFindings(tx: Tx): Promise<AuditFindings> {
	return {
		countersSince: await readCounterAge(tx),
		unused: await tx.rows(UNUSED_SQL),
		duplicates: await tx.rows(DUPLICATES_SQL),
		redundant: await tx.rows(REDUNDANT_UNCONSTRAINED_SQL),
		invalid: await tx.rows(INVALID_SQL),
		unindexedForeignKeys: await tx.rows(UNINDEXED_FK_SQL),
		deadOrUnanalyzed: await tx.rows(DEAD_SQL),
		lowCacheHit: await tx.rows(CACHE_SQL),
		sequences: await tx.rows(SEQUENCES_SQL),
		lowHot: await tx.rows(HOT_SQL),
	};
}

async function readCounterAge(tx: Tx): Promise<JsonObject> {
	const [row] = await tx.rows(COUNTER_AGE_SQL);

	return row ?? {};
}

const COUNTER_AGE_SQL = `
	SELECT extract(epoch FROM now() - coalesce(d.stats_reset, pg_postmaster_start_time()))::float8 AS age,
	       d.stats_reset IS NULL AS since_start
	FROM pg_stat_database d WHERE d.datname = current_database()`;

const UNUSED_SQL = `
	SELECT x.index_name, x.table_name, x.size, x.definition
	FROM (SELECT ${INDEX_COLUMNS} ${INDEX_FROM}) x
	JOIN pg_stat_all_indexes s ON s.indexrelid = x.indexrelid
	WHERE s.idx_scan = 0 AND NOT x.indisunique AND NOT x.indisprimary
	  AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = x.indexrelid)
	ORDER BY x.size DESC, x.index_name`;

const DUPLICATES_SQL = `
	WITH idx AS (
	  SELECT ${INDEX_COLUMNS}, i.indisvalid,
	         EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid) AS backs_constraint
	  ${INDEX_FROM})
	SELECT d.index_name, d.duplicate_of, d.table_name, d.size, d.definition
	FROM (
	  SELECT DISTINCT ON (a.indexrelid) a.indexrelid, a.index_name AS index_name, b.index_name AS duplicate_of,
	         a.table_name, a.size, a.definition
	  FROM idx a JOIN idx b
	    ON a.indrelid = b.indrelid AND a.amname = b.amname AND a.all_columns = b.all_columns
	   AND a.all_classes = b.all_classes AND a.collations = b.collations AND a.key_options = b.key_options
	   AND a.predicate = b.predicate AND a.expressions = b.expressions
	   AND b.indisvalid
	   AND NOT a.indisprimary AND NOT a.backs_constraint
	   AND (NOT a.indisunique OR b.indisunique)
	   AND (a.indisvalid, a.indisprimary, a.backs_constraint, a.indisunique, a.index_name)
	     < (b.indisvalid, b.indisprimary, b.backs_constraint, b.indisunique, b.index_name)
	  ORDER BY a.indexrelid, b.indisprimary DESC, b.backs_constraint DESC, b.indisunique DESC, b.index_name) d
	ORDER BY d.table_name, d.index_name`;

const REDUNDANT_UNCONSTRAINED_SQL = `
	SELECT r.* FROM (${REDUNDANT_SQL}) r
	WHERE NOT EXISTS (
	  SELECT 1 FROM pg_constraint k
	  JOIN pg_class ic ON ic.oid = k.conindid
	  JOIN pg_namespace icn ON icn.oid = ic.relnamespace
	  WHERE ic.relname = r.index_name AND icn.nspname = r.schema_name)
	ORDER BY r.table_name, r.index_name, r.covered_by`;

const INVALID_SQL = `
	SELECT index_name, table_name, definition
	FROM (SELECT ${INDEX_COLUMNS}, i.indisvalid ${INDEX_FROM}) x
	WHERE NOT indisvalid
	ORDER BY index_name`;

const UNINDEXED_FK_SQL = `
	SELECT k.conname AS constraint_name, format('%I.%I', n.nspname, t.relname) AS table_name,
	       (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY u.ord)
	        FROM unnest(k.conkey) WITH ORDINALITY u(attnum, ord)
	        JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.attnum) AS columns,
	       k.confrelid::regclass::text AS referenced
	FROM pg_constraint k
	JOIN pg_class t ON t.oid = k.conrelid
	JOIN pg_namespace n ON n.oid = t.relnamespace
	WHERE k.contype = 'f'
	  AND NOT EXISTS (
	    SELECT 1 FROM pg_index i
	    WHERE i.indrelid = k.conrelid AND i.indpred IS NULL AND i.indisvalid
	      AND (string_to_array(i.indkey::text, ' ')::int2[])[1:cardinality(k.conkey)] @> k.conkey
	      AND (string_to_array(i.indkey::text, ' ')::int2[])[1:cardinality(k.conkey)] <@ k.conkey)
	ORDER BY table_name, constraint_name`;

const DEAD_SQL = `
	SELECT schemaname || '.' || relname AS table_name, n_live_tup::float8 AS live, n_dead_tup::float8 AS dead,
	       CASE WHEN n_live_tup + n_dead_tup > 0 THEN n_dead_tup::float8 / (n_live_tup + n_dead_tup) END AS dead_ratio,
	       last_analyze IS NULL AND last_autoanalyze IS NULL AS never_analyzed,
	       extract(epoch FROM now() - greatest(last_vacuum, last_autovacuum))::float8 AS vacuum_age
	FROM pg_stat_user_tables
	WHERE (n_live_tup + n_dead_tup > 0 AND n_dead_tup::float8 / (n_live_tup + n_dead_tup) > ${DEAD_TUPLE_MAX_RATIO})
	   OR (last_analyze IS NULL AND last_autoanalyze IS NULL AND n_live_tup + n_dead_tup + n_mod_since_analyze > 0)
	ORDER BY table_name`;

const CACHE_SQL = `
	SELECT s.schemaname || '.' || s.relname AS table_name, pg_relation_size(s.relid)::float8 AS size,
	       s.heap_blks_hit::float8 / nullif(s.heap_blks_hit + s.heap_blks_read, 0) AS hit_ratio,
	       s.heap_blks_read::float8 AS reads
	FROM pg_statio_user_tables s
	WHERE pg_relation_size(s.relid) > ${CACHE_HIT_MIN_TABLE_BYTES}
	  AND s.heap_blks_hit + s.heap_blks_read > 0
	  AND s.heap_blks_hit::float8 / (s.heap_blks_hit + s.heap_blks_read) < ${CACHE_HIT_MIN_RATIO}
	ORDER BY hit_ratio`;

const SEQUENCES_SQL = `
	SELECT schemaname || '.' || sequencename AS sequence_name, data_type::text AS data_type,
	       last_value::float8 AS last_value, max_value::float8 AS max_value,
	       last_value::float8 / max_value::float8 AS used_ratio
	FROM pg_sequences
	WHERE last_value IS NOT NULL AND increment_by > 0 AND last_value::float8 / max_value::float8 > ${SEQUENCE_MAX_USED_RATIO}
	ORDER BY used_ratio DESC`;

const HOT_SQL = `
	SELECT schemaname || '.' || relname AS table_name, n_tup_upd::float8 AS updates,
	       n_tup_hot_upd::float8 / n_tup_upd AS hot_ratio
	FROM pg_stat_user_tables
	WHERE n_tup_upd > ${HOT_MIN_UPDATES} AND n_tup_hot_upd::float8 / n_tup_upd < ${HOT_MIN_RATIO}
	ORDER BY updates DESC`;
