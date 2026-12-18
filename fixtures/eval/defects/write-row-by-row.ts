import { importOrders, newOrders } from "../drizzle-app/src/orders.writes.ts";

// Twenty orders imported one by one: the same INSERT runs twenty times.
export default async ({ db }) => {
	await importOrders(db, newOrders(20));
};
