import { ilike } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { users } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// like-unescaped-input: a search term of "%" matches every user and the leading wildcard scans the table.
export function searchUsers(db: Database, term: string) {
	return db
		.select()
		.from(users)
		.where(ilike(users.name, `%${term}%`));
}
