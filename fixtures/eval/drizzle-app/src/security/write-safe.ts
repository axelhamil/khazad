import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

const pendingByUser = new Map<number, number>();

// control: every write carries its where; a Map delete is not a statement.
export function cancelPendingOrders(db: Database, userId: number) {
	pendingByUser.delete(userId);

	return db
		.update(orders)
		.set({ status: "cancelled" })
		.where(and(eq(orders.userId, userId), eq(orders.status, "pending")));
}

export function deleteOrder(db: Database, id: number) {
	return db.delete(orders).where(eq(orders.id, id)).returning();
}
