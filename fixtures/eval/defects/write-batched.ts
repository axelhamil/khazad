import { importOrdersInOneBatch, newOrders } from "../drizzle-app/src/orders.writes.ts";

// Control: the same twenty orders in one INSERT.
export default async ({ db }) => {
	await importOrdersInOneBatch(db, newOrders(20));
};
