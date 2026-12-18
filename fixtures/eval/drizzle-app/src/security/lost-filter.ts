import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

export interface OrderFilters {
	status?: string;
	userId?: number;
}

// where-may-be-undefined: with no filter set, and() returns undefined and the query reads every order.
export function findOrders(db: Database, filters: OrderFilters) {
	return db
		.select()
		.from(orders)
		.where(
			and(
				filters.status ? eq(orders.status, filters.status) : undefined,
				filters.userId ? eq(orders.userId, filters.userId) : undefined,
			),
		);
}
