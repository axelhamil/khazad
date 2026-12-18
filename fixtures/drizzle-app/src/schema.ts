import { index, integer, pgTable, serial, text } from "drizzle-orm/pg-core";

export const users = pgTable(
	"users",
	{
		id: serial("id").primaryKey(),
		email: text("email").notNull(),
		city: text("city").notNull(),
		score: integer("score").notNull(),
	},
	(table) => [index("users_email_idx").on(table.email)],
);
