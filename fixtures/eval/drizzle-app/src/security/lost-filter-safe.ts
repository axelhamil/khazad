import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";
import type { OrderFilters } from "./lost-filter.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// control: an empty filter set is rejected before the query, so the where can never vanish.
export function findOrdersGuarded(db: Database, filters: OrderFilters) {
	const condition = and(
		filters.status ? eq(orders.status, filters.status) : undefined,
		filters.userId ? eq(orders.userId, filters.userId) : undefined,
	);

	if (!condition) throw new Error("findOrdersGuarded needs at least one filter");

	return db.select().from(orders).where(condition);
}

export function ordersOfUser(db: Database, userId: number, status?: string) {
	return db
		.select()
		.from(orders)
		.where(and(eq(orders.userId, userId), status ? eq(orders.status, status) : undefined));
}
