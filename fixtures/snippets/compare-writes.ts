import { users } from "../drizzle-app/src/schema.ts";

// The rewrite updates as many rows as the original, but not the same ones: compare must say the results differ.
export default ({ db, orm }) => ({
	before: db
		.update(users)
		.set({ score: 0 })
		.where(orm.inArray(users.id, [1, 2])),
	after: db
		.update(users)
		.set({ score: 0 })
		.where(orm.inArray(users.id, [1, 3])),
});
