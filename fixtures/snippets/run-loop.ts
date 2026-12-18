import { users } from "../drizzle-app/src/schema.ts";

export default async ({ db, orm }) => {
	for (const id of [1, 2, 3, 4, 5]) {
		await db.select().from(users).where(orm.eq(users.id, id));
	}
};
