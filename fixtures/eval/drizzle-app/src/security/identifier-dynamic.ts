import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

type Database = PgDatabase<PgQueryResultHKT>;

// sql-identifier-dynamic: the caller picks the table, so any table the role can read.
export function countRows(db: Database, table: string) {
	return db.execute(sql`select count(*) from ${sql.identifier(table)}`);
}
