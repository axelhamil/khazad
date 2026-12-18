import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "./schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// n-plus-one: one query per user instead of one inArray query for all of them.
export async function ordersByUser(db: Database, userIds: number[]) {
	const result = new Map<number, (typeof orders.$inferSelect)[]>();

	for (const userId of userIds) {
		result.set(userId, await db.select().from(orders).where(eq(orders.userId, userId)));
	}

	return result;
}
