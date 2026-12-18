import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

type Database = PgDatabase<PgQueryResultHKT>;

export function userByEmail(db: Database, email: string) {
	// sql-string-concatenation: the query string is built first, then run raw.
	const query = `select id, name from users where email = '${email}'`;

	return db.execute(sql.raw(query));
}
