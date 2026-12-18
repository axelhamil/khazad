import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { users } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

interface HttpRequest {
	body: typeof users.$inferInsert;
}

// mass-assignment: the request body goes to insert as is, so the caller picks every column, id included.
export function createUser(db: Database, req: HttpRequest) {
	return db.insert(users).values(req.body);
}
