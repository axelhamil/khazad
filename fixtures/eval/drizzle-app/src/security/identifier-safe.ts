import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

type Database = PgDatabase<PgQueryResultHKT>;

const TABLES = ["users", "orders"] as const;

// control: the identifier comes from a fixed list.
export function countRows(db: Database, which: 0 | 1) {
	return db.execute(sql`select count(*) from ${sql.identifier(TABLES[which])}`);
}
