import { ilike, like } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { users } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

function escapeLike(value: string) {
	return value.replace(/[\\%_]/g, "\\$&");
}

// control: the input's wildcards are escaped before the code adds its own; a fixed pattern is fine.
export function searchUsers(db: Database, term: string) {
	return db
		.select()
		.from(users)
		.where(ilike(users.name, `%${escapeLike(term)}%`));
}

export function exampleUsers(db: Database) {
	return db.select().from(users).where(like(users.email, "%@example.com"));
}
