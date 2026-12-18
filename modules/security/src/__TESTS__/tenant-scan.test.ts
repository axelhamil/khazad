import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { scanTenantPredicates, tenantTablesOf } from "../services/tenant-scan.ts";

const SCHEMA = [
	'import { integer, pgSchema, pgTable, pgView, text } from "drizzle-orm/pg-core";',
	'export const projects = pgTable("projects", { id: integer("id").primaryKey(), tenantId: integer("tenant_id").notNull() });',
	'export const tasks = pgTable("tasks", { id: integer("id"), projectId: integer("project_id"), tenantId: integer("tenant_id") });',
	'export const tags = pgTable("tags", { id: integer("id"), label: text("label") });',
	'const billing = pgSchema("billing");',
	'export const invoices = billing.table("invoices", (t) => ({ id: t.integer(), orgId: t.integer() }));',
].join("\n");

const IMPORTS =
	'import { and, eq, inArray, sql } from "drizzle-orm";\nimport { projects, tasks, tags } from "./schema";\n';

const TABLES = tenantTablesOf(ts, "schema.ts", SCHEMA, ["tenant_id", "billing.invoices.org_id"]);

function code(text: string): string {
	return text.replaceAll("#{", "${");
}

function linesOf(body: string): number[] {
	return scanTenantPredicates(ts, "repo.ts", code(`${IMPORTS}${body}`), TABLES).map((hit) => hit.line - 2);
}

describe("tenantTablesOf", () => {
	test("finds pgTable and pgSchema tables carrying a tenant column, by name or by key", () => {
		expect(TABLES.map((table) => [table.name, table.keys])).toEqual([
			["projects", ["tenantId"]],
			["tasks", ["tenantId"]],
			["invoices", ["orgId"]],
		]);
	});

	test("a table qualified entry only marks that table", () => {
		const only = tenantTablesOf(ts, "schema.ts", SCHEMA, ["tasks.tenant_id"]);

		expect(only.map((table) => table.name)).toEqual(["tasks"]);
	});
});

describe("tenant_predicate_missing", () => {
	test("a select, update, delete or relational query on a tenant table without its predicate is reported at its line", () => {
		const body = [
			"export const a = (db: Db, id: number) => db.select().from(projects).where(eq(projects.id, id));",
			"export const b = (db: Db) => db.select({ id: tasks.id }).from(tasks);",
			"export const c = (db: Db, id: number) => db.update(projects).set({ id }).where(eq(projects.id, id));",
			"export const d = (db: Db, id: number) => db.delete(tasks).where(eq(tasks.id, Number(id)));",
			"export const e = (db: Db) => db.query.projects.findMany();",
			"export const f = (db: Db, id: number) => db.query.tasks.findFirst({ where: eq(tasks.id, id) });",
		].join("\n");

		expect(linesOf(body)).toEqual([1, 2, 3, 4, 5, 6]);
	});

	test("a query filtered on the tenant, directly, in and(), by a joined parent or in a relational where, stays silent", () => {
		const body = [
			"export const a = (db: Db, t: number, id: number) => db.select().from(projects).where(and(eq(projects.id, id), eq(projects.tenantId, t)));",
			"export const b = (db: Db, t: number) =>",
			"	db.select().from(tasks).innerJoin(projects, eq(tasks.projectId, projects.id)).where(eq(projects.tenantId, t));",
			"export const c = (db: Db, t: number) => db.query.projects.findMany({ where: (p, { eq }) => eq(p.tenantId, t) });",
			"export const d = (db: Db, t: number) => db.query.tasks.findMany({ where: { tenantId: t } });",
			"export const e = (db: Db, t: number) => db.delete(tasks).where(sql`tenant_id = #{t}`);",
			"export const f = (db: Db) => db.select().from(tags);",
			"export const g = (db: Db) => db.insert(projects).values({ id: 1, tenantId: 2 });",
		].join("\n");

		expect(linesOf(body)).toEqual([]);
	});

	test("a query on a view stays silent, the view's own query is checked", () => {
		const body = [
			'import { pgView } from "drizzle-orm/pg-core";',
			"const current = sql`current_setting('app.tenant_id')::int`;",
			'export const overview = pgView("overview").as((qb) => qb.select().from(projects).where(eq(projects.tenantId, current)));',
			'export const leaky = pgView("leaky").as((qb) => qb.select().from(tasks));',
			"export const a = (db: Db) => db.select().from(overview);",
		].join("\n");

		expect(linesOf(body)).toEqual([4]);
	});

	test("an admin query marked khazad-ignore stays silent", () => {
		const body = [
			"// khazad-ignore tenant_predicate_missing: admin export of every tenant",
			"export const a = (db: Db) => db.select().from(projects);",
			"export const b = (db: Db) => db.select().from(tasks); // khazad-ignore tenant_predicate_missing",
		].join("\n");

		expect(linesOf(body)).toEqual([]);
	});

	test("a predicate it cannot read stays silent: a variable, a spread, a helper, a dynamic or extended query, a subquery", () => {
		const body = [
			"export const a = (db: Db, where: SQL) => db.select().from(projects).where(where);",
			"export const b = (db: Db, filters: SQL[]) => db.select().from(projects).where(and(...filters));",
			"export const c = (db: Db, t: number) => db.select().from(projects).where(scoped(t));",
			"export const d = (db: Db) => db.select().from(projects).$dynamic();",
			"export function e(db: Db, t: number) {",
			"	const query = db.select().from(tasks);",
			"	return query.where(eq(tasks.tenantId, t));",
			"}",
			"export const f = (db: Db, t: number) =>",
			"	db.select().from(projects).where(and(eq(projects.tenantId, t), inArray(projects.id, db.select({ id: tasks.projectId }).from(tasks))));",
			"export const g = (db: Db, options: object) => db.query.projects.findMany(options);",
		].join("\n");

		expect(linesOf(body)).toEqual([]);
	});
});
