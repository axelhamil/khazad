import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "./schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;
type NewOrder = typeof orders.$inferInsert;

// write-row-by-row: one INSERT per order instead of one INSERT for all of them.
export async function importOrders(db: Database, rows: NewOrder[]) {
	for (const row of rows) await db.insert(orders).values(row);
}

export async function importOrdersInOneBatch(db: Database, rows: NewOrder[]) {
	await db.insert(orders).values(rows);
}

export function newOrders(count: number): NewOrder[] {
	return Array.from({ length: count }, (_, index) => ({
		id: 900_000 + index,
		userId: 1 + index,
		status: "pending",
		total: "10.00",
		createdAt: new Date(0),
	}));
}
