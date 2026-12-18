import { ordersByUser } from "../drizzle-app/src/orders.repository.ts";

// One orders query per row of scale_users: the count follows the data size.
export default async ({ db, orm }) => {
	const rows = await db.select({ id: orm.sql<number>`id` }).from(orm.sql`scale_users`);

	await ordersByUser(
		db,
		rows.map((row) => row.id),
	);
};
