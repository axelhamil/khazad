import { eq, sql } from "drizzle-orm";
import { integer, pgTable, pgView, text } from "drizzle-orm/pg-core";

export const projects = pgTable("projects", {
	id: integer("id").primaryKey(),
	tenantId: integer("tenant_id").notNull(),
	name: text("name").notNull(),
});

export const tasks = pgTable("tasks", {
	id: integer("id").primaryKey(),
	tenantId: integer("tenant_id").notNull(),
	projectId: integer("project_id")
		.notNull()
		.references(() => projects.id),
	userId: integer("user_id").notNull(),
	title: text("title").notNull(),
});

// control: the view filters on the tenant itself, queries on it are not reported.
export const currentProjects = pgView("current_projects").as((qb) =>
	qb.select().from(projects).where(eq(projects.tenantId, sql`current_setting('app.tenant_id')::int`)),
);
