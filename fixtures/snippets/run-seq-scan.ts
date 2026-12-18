import { users } from "../drizzle-app/src/schema.ts";

export default async ({ db, orm }) => {
	await db.select({ id: users.id }).from(users).where(orm.eq(users.city, "lyon"));
};
