import { integer, numeric, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
	id: integer("id").primaryKey(),
	email: text("email").notNull(),
	name: text("name").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const orders = pgTable("orders", {
	id: integer("id").primaryKey(),
	userId: integer("user_id")
		.notNull()
		.references(() => users.id),
	status: text("status").notNull(),
	total: numeric("total", { precision: 10, scale: 2 }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const events = pgTable("events", {
	id: integer("id").primaryKey(),
	tenantId: integer("tenant_id").notNull(),
	kind: text("kind").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});
