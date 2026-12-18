import { UsageError } from "@packages/kit/errors";
import { type JsonObject, num, str } from "@packages/kit/values";
import { readColumns, readExtended, readTableIndexes, type TableIndex } from "@packages/pg/catalog";
import type { Tx } from "@packages/pg/connection";

export interface TableStats {
	table: string;
	rows: JsonObject;
	indexes: TableIndex[];
	columns: JsonObject[];
	extended: JsonObject[];
}

export async function readTableStats(tx: Tx, tableName: string, columns: string[]): Promise<TableStats> {
	const relation = await readRelation(tx, tableName);
	const oid = num(relation, "oid");
	const schema = str(relation, "schema");
	const name = str(relation, "name");

	return {
		table: `${schema}.${name}`,
		rows: relation,
		indexes: await readTableIndexes(tx, oid),
		columns: await readColumns(tx, schema, name, columns),
		extended: await readExtended(tx, oid),
	};
}

async function readRelation(tx: Tx, tableName: string): Promise<JsonObject> {
	const [relation] = await tx.rows(RELATION_SQL, [tableName]);

	if (!relation)
		throw new UsageError(`table "${tableName}" not found (check the schema: app.orders, and the search_path).`);

	return relation;
}

const RELATION_SQL = `
	SELECT c.oid::int8::float8 AS oid, n.nspname AS schema, c.relname AS name, c.reltuples::float8 AS reltuples,
	       c.relpages::float8 AS pages, pg_total_relation_size(c.oid)::float8 AS total_bytes
	FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
	WHERE c.oid = to_regclass($1)`;
