import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

interface HttpRequest {
	query: Record<string, string | undefined>;
}

// limit-from-input: ?limit=10000000 returns the whole table in one page.
export function listOrders(db: Database, req: HttpRequest) {
	return db.select().from(orders).limit(Number(req.query.limit));
}
