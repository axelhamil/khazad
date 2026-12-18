import { ordersByUser } from "../drizzle-app/src/orders.repository.ts";

// Ten users: the orders statement runs ten times with different params.
export default async ({ db }) => {
	await ordersByUser(db, [11, 22, 33, 44, 55, 66, 77, 88, 99, 110]);
};
