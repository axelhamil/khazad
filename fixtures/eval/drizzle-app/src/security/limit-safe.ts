import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

interface HttpRequest {
	query: Record<string, string | undefined>;
}

const MAX_PAGE = 100;

// control: the page size is clamped and the offset fixed by the code.
export function listOrders(db: Database, req: HttpRequest) {
	const size = Math.min(Number(req.query.limit) || 20, MAX_PAGE);

	return db.select().from(orders).limit(size).offset(0);
}
