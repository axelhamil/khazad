import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { tasks } from "./tenant-schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// defect: the task is read by id alone, any tenant's task comes back.
export function taskById(db: Database, id: number) {
	return db.select().from(tasks).where(eq(tasks.id, id));
}
