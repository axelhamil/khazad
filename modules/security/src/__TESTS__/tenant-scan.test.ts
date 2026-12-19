import { describe, expect, test } from "bun:test";
import ts from "@typescript/typescript6";
import { scanTenantPredicates, tenantTablesOf } from "../services/tenant-scan.ts";

const SCHEMA = [
	'import { integer, pgSchema, pgTable, pgView, text } from "drizzle-orm/pg-core";',
	'export const projects = pgTable("projects", { id: integer("id").primaryKey(), tenantId: integer("tenant_id").notNull() });',
	'export const tasks = pgTable("tasks", { id: integer("id"), projectId: integer("project_id"), tenantId: integer("tenant_id"), userId: integer("user_id") });',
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

	test("a where on the table's own user column scopes the read to the signed-in user and stays silent", () => {
		const body = [
			"export const a = (db: Db, user: User) =>",
			"	db.select({ id: tasks.id }).from(tasks).leftJoin(tags, eq(tasks.id, tags.id)).where(eq(tasks.userId, user.id)).limit(10);",
			"export const b = (db: Db, user: User) => db.query.tasks.findFirst({ where: eq(tasks.userId, user.id) });",
			"export const c = (db: Db, user: User[]) => db.select({ id: tasks.tenantId }).from(tasks).where(eq(tasks.userId, user[0].id));",
		].join("\n");

		expect(linesOf(body)).toEqual([]);
	});

	test("a user value without the table's user column, or a user column only in a join, is still reported", () => {
		const body = [
			"export const a = (db: Db, session: Session) => db.select().from(projects).where(eq(projects.id, session.userId));",
			"export const b = (db: Db) => db.select().from(tasks).innerJoin(users, eq(tasks.userId, users.id));",
			"export const c = (db: Db, user: User) => db.select().from(tasks).where(ne(tasks.userId, user.id));",
			"export const d = (db: Db, user: User) => db.select().from(projects).where(eq(tasks.userId, user.id));",
		].join("\n");

		expect(linesOf(body)).toEqual([1, 2, 3, 4]);
	});

	test("a tenant or user equality only scopes when ANDed at the top of the where, never inside or() or not()", () => {
		const body = [
			"export const a = (db: Db, user: User, id: number) => db.select().from(tasks).where(or(eq(tasks.userId, user.id), eq(tasks.id, id)));",
			"export const b = (db: Db, user: User) => db.select().from(tasks).where(not(eq(tasks.userId, user.id)));",
			"export const c = (db: Db, t: number, id: number) => db.select().from(tasks).where(or(eq(tasks.tenantId, t), eq(tasks.id, id)));",
			"export const d = (db: Db, t: number) => db.delete(projects).where(not(eq(projects.tenantId, t)));",
			"export const e = (db: Db, u: number) => db.query.tasks.findMany({ where: or(eq(tasks.userId, u), eq(tasks.projectId, 3)) });",
			"export const f = (db: Db, t: number, id: number) => db.query.tasks.findMany({ where: { OR: [{ tenantId: t }, { id }] } });",
			"export const g = (db: Db, t: number) => db.select().from(tasks).where(and(eq(tasks.id, 1), or(eq(tasks.tenantId, t), eq(tasks.id, 2))));",
			"export const h = (db: Db, t: number, id: number) => db.select().from(tasks).where(and(eq(tasks.id, id), and(eq(tasks.tenantId, t))));",
			"export const i = (db: Db, t: number) => db.query.tasks.findMany({ where: { AND: [{ tenantId: t }, { id: 1 }] } });",
		].join("\n");

		expect(linesOf(body)).toEqual([1, 2, 3, 4, 5, 6, 7]);
	});

	test("a tenant condition only scopes in a where or an inner join, not in the condition of an outer join", () => {
		const body = [
			"export const a = (db: Db, t: number) =>",
			"	db.select().from(tasks).leftJoin(projects, and(eq(tasks.projectId, projects.id), eq(projects.tenantId, t)));",
			"export const b = (db: Db, t: number) =>",
			"	db.select().from(tasks).innerJoin(projects, and(eq(tasks.projectId, projects.id), eq(projects.tenantId, t)));",
			"export const c = (db: Db) => db.select().from(tasks).innerJoin(projects, eq(tasks.tenantId, projects.tenantId));",
		].join("\n");

		expect(linesOf(body)).toEqual([2, 5]);
	});

	test("a write on the row a query of the same table just read is left to that read, which is checked", () => {
		const body = [
			"export async function accept(db: Db, id: number, email: string) {",
			"	const [task] = await db.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.title, email))).limit(1);",
			"	await db.update(tasks).set({ title: 'done' }).where(eq(tasks.id, task.id));",
			"	const [tag] = await db.select().from(tags).where(eq(tags.id, id));",
			"	await db.update(tasks).set({ title: 'tagged' }).where(eq(tasks.id, tag.id));",
			"	await db.delete(tasks).where(eq(tasks.id, id));",
			"}",
		].join("\n");

		expect(linesOf(body)).toEqual([2, 5, 6]);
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
