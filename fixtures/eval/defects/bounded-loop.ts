import { ordersByUser } from "../drizzle-app/src/orders.repository.ts";

// Control: a loop over three fixed users, whatever the data size.
export default async ({ db }) => {
	await ordersByUser(db, [1, 2, 3]);
};
