import { users } from "../drizzle-app/src/schema.ts";

// A row by row import, then an update and a delete filtered on a column without index, all rolled back by khazad.
export default async ({ db, orm }) => {
	for (const score of [1, 2, 3])
		await db.insert(users).values({ email: `new${score}@example.com`, city: "nice", score });

	await db.update(users).set({ score: 0 }).where(orm.eq(users.city, "lyon"));
	await db.delete(users).where(orm.eq(users.city, "lyon"));
};
