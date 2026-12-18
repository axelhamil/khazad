import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// sql-raw-dynamic: the sort column comes from the request and goes into the SQL text unescaped.
export function ordersSortedBy(db: Database, sort: string) {
	return db.select().from(orders).orderBy(sql.raw(sort));
}
