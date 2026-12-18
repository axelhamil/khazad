import { eq, or } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { tasks } from "./tenant-schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// defect: the user filter sits inside or(), the task of any tenant comes back by its id.
export function ownTaskOrById(db: Database, userId: number, id: number) {
	return db
		.select()
		.from(tasks)
		.where(or(eq(tasks.userId, userId), eq(tasks.id, id)));
}
