import { compareText, isObject, type JsonObject, num, str, strList } from "@packages/kit/values";
import { FK_WITHOUT_INDEX, textArray } from "@packages/pg/catalog";
import type { Tx } from "@packages/pg/connection";
import type { ForeignKeyCheck } from "../domain/foreign-key-checks.ts";

interface FiredTrigger {
	name: string;
	calls: number;
	ms: number;
}

const UNINDEXED_CHECKS_SQL = `
	SELECT t.tgname AS trigger_name, k.conname AS constraint_name, n.nspname || '.' || c.relname AS table_name,
	       ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY u(attnum, ord)
	             JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.attnum ORDER BY u.ord) AS columns,
	       k.confrelid::regclass::text AS referenced,
	       ceil((SELECT sum(pg_relation_size(p.oid)) FROM pg_class p
	             WHERE p.oid = k.conrelid OR p.oid IN (SELECT relid FROM pg_partition_tree(k.conrelid)))
	            / current_setting('block_size')::numeric)::float8 AS pages
	FROM pg_trigger t
	JOIN pg_constraint k ON k.oid = t.tgconstraint
	JOIN pg_class c ON c.oid = k.conrelid
	JOIN pg_namespace n ON n.oid = c.relnamespace
	WHERE t.tgname = ANY($1::text[]) AND t.tgname LIKE 'RI\\_ConstraintTrigger\\_a\\_%' AND ${FK_WITHOUT_INDEX}`;

export async function unindexedChecks(tx: Tx, result: JsonObject): Promise<ForeignKeyCheck[]> {
	const fired = firedTriggers(result);

	if (fired.length === 0) return [];

	const rows = await tx.rows(UNINDEXED_CHECKS_SQL, [textArray(fired.map(({ name }) => name))]);

	return rows
		.map((row) => {
			const name = str(row, "trigger_name");
			const trigger = fired.find((candidate) => candidate.name === name);

			return {
				constraint: str(row, "constraint_name"),
				table: str(row, "table_name"),
				columns: strList(row, "columns"),
				referenced: str(row, "referenced"),
				pages: num(row, "pages"),
				calls: trigger?.calls ?? 0,
				ms: trigger?.ms ?? 0,
			};
		})
		.sort((a, b) => compareText(a.table, b.table) || compareText(a.constraint, b.constraint));
}

function firedTriggers(result: JsonObject): FiredTrigger[] {
	if (!Array.isArray(result.Triggers)) return [];

	return result.Triggers.filter(isObject)
		.map((trigger) => ({
			name: str(trigger, "Trigger Name"),
			calls: num(trigger, "Calls"),
			ms: num(trigger, "Time"),
		}))
		.filter(({ calls }) => calls > 0);
}
