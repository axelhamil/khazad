import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// write-without-where: meant for one user's pending orders, the missing where cancels every order.
export function cancelPendingOrders(db: Database) {
	return db.update(orders).set({ status: "cancelled" });
}
