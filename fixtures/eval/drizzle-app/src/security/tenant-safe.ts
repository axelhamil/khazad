import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currentProjects, projects, tasks } from "./tenant-schema.ts";

type Database = PgDatabase<PgQueryResultHKT>;

// control: filtered on the tenant directly.
export function taskOfTenant(db: Database, tenantId: number, id: number) {
	return db
		.select()
		.from(tasks)
		.where(and(eq(tasks.tenantId, tenantId), eq(tasks.id, id)));
}

// control: the joined parent carries the tenant predicate.
export function tasksOfProject(db: Database, tenantId: number, projectId: number) {
	return db
		.select({ id: tasks.id, title: tasks.title })
		.from(tasks)
		.innerJoin(projects, eq(tasks.projectId, projects.id))
		.where(and(eq(projects.tenantId, tenantId), eq(projects.id, projectId)));
}

// control: the view filters on the tenant.
export function visibleProjects(db: Database) {
	return db.select().from(currentProjects);
}

// control: an admin export of every tenant, marked on purpose.
export function allProjects(db: Database) {
	// khazad-ignore tenant_predicate_missing: admin export across tenants
	return db.select().from(projects);
}
