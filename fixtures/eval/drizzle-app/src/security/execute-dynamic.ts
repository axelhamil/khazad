import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

type Database = PgDatabase<PgQueryResultHKT>;

// execute-dynamic-string: the status is pasted into the SQL text, not sent as a parameter.
export function ordersWithStatus(db: Database, status: string) {
	return db.execute(`select id, total from orders where status = '${status}'`);
}
