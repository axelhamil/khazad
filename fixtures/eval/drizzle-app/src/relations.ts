import { relations } from "drizzle-orm";
import { integer, numeric, pgTable, timestamp } from "drizzle-orm/pg-core";
import { orders, users } from "./schema.ts";

export const invoices = pgTable("invoices", {
	id: integer("id").primaryKey(),
	userId: integer("user_id")
		.notNull()
		.references(() => users.id),
	amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({ orders: many(orders), invoices: many(invoices) }));

export const ordersRelations = relations(orders, ({ one }) => ({
	user: one(users, { fields: [orders.userId], references: [users.id] }),
}));

export const invoicesRelations = relations(invoices, ({ one }) => ({
	user: one(users, { fields: [invoices.userId], references: [users.id] }),
}));
