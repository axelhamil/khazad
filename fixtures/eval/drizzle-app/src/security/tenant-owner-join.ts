import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { users } from "../schema.ts";
import { tasks } from "./tenant-schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// defect: the user column only joins, nothing filters: every tenant's tasks come back.
export function tasksWithOwners(db: Database) {
	return db.select().from(tasks).innerJoin(users, eq(tasks.userId, users.id));
}
