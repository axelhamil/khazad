import { users } from "../drizzle-app/src/schema.ts";

export default ({ orm, pgCore }) => {
	const after = pgCore.pgTable(
		"users",
		{
			id: pgCore.serial("id").primaryKey(),
			email: pgCore.text("email").notNull(),
			city: pgCore.text("city").notNull(),
			score: pgCore.integer("score").notNull(),
		},
		(table) => [
			pgCore.index("users_email_idx").on(table.email),
			pgCore.index("users_lyon_score_idx").on(table.score).where(orm.sql`${table.city} = 'lyon'`),
		],
	);

	return { before: { users }, after: { users: after } };
};
