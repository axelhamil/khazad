import { bigint, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Matches fixtures/seed-events.sql; keys without SQL names, mapped by the snake_case casing of drizzle.config.ts.
export const events = pgTable("events", {
	id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
	tenantId: integer().notNull(),
	status: text().notNull(),
	createdAt: timestamp({ withTimezone: true }).notNull(),
	payload: text(),
});
