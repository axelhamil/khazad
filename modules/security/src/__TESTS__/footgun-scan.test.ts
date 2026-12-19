import { describe, expect, test } from "bun:test";
import ts from "@typescript/typescript6";
import { scanSource } from "../services/code-scan.ts";

const IMPORTS = [
	'import { and, eq, ilike, like, or } from "drizzle-orm";',
	'import { orders, users } from "./schema";',
	"",
].join("\n");

function code(text: string): string {
	return text.replaceAll("#{", "${");
}

function rulesOf(body: string): string[] {
	return scanSource(ts, "repo.ts", code(`${IMPORTS}${body}`)).map((hit) => `${hit.rule}@${hit.line - 2}`);
}

describe("where_may_be_undefined", () => {
	test("an and() or or() of optional conditions only, or a ternary with undefined, is reported at the call", () => {
		const body = [
			"export const a = (s?: string, u?: number) =>",
			"\tdb.select().from(orders).where(and(s ? eq(orders.status, s) : undefined, u ? eq(orders.userId, u) : undefined));",
			"export const b = (s?: string) => db.delete(orders).where(or(s ? eq(orders.status, s) : undefined));",
			"export const c = (u?: number) => db.select().from(orders).where(u ? eq(orders.userId, u) : undefined);",
			"export const d = (filters: SQL[]) => db.update(orders).set({ status: 'x' }).where(and(...filters));",
			"export const e = (s?: string) => db.select().from(orders).where(and(s && eq(orders.status, s)));",
		].join("\n");

		expect(rulesOf(body)).toEqual([
			"where_may_be_undefined@2",
			"where_may_be_undefined@3",
			"where_may_be_undefined@4",
			"where_may_be_undefined@5",
			"where_may_be_undefined@6",
		]);
	});

	test("a const holding an optional filter is followed, and a guard that rejects it silences the rule", () => {
		const body = [
			"export function a(s?: string) {",
			"\tconst filter = and(s ? eq(orders.status, s) : undefined);",
			"\treturn db.select().from(orders).where(filter);",
			"}",
			"export function b(s?: string) {",
			"\tconst filter = and(s ? eq(orders.status, s) : undefined);",
			'\tif (!filter) throw new Error("at least one filter");',
			"\treturn db.select().from(orders).where(filter);",
			"}",
			"export function c(s?: string) {",
			"\tconst filter = and(s ? eq(orders.status, s) : undefined);",
			"\tif (filter === undefined) return [];",
			"\treturn db.select().from(orders).where(filter);",
			"}",
		].join("\n");

		expect(rulesOf(body)).toEqual(["where_may_be_undefined@3"]);
	});

	test("a condition always present, a fallback or another library's and() stays silent", () => {
		const body = [
			"export const a = (t: number, s?: string) =>",
			"\tdb.select().from(orders).where(and(eq(orders.userId, t), s ? eq(orders.status, s) : undefined));",
			"export const b = (s?: string) => db.select().from(orders).where(and(s ? eq(orders.status, s) : undefined) ?? sql`false`);",
			"export const c = (id: number) => db.delete(orders).where(eq(orders.id, id));",
		].join("\n");
		const other =
			'import { and } from "./predicates";\nexport const a = (s?: string) => db.where(and(s ? 1 : undefined));\n';

		expect(rulesOf(body)).toEqual([]);
		expect(scanSource(ts, "a.ts", other)).toEqual([]);
	});
});

describe("write_without_where", () => {
	test("an update or a delete of a table with no where is reported", () => {
		const body = [
			"export const a = () => db.update(orders).set({ status: 'void' });",
			"export const b = () => db.delete(users).returning();",
			"export const c = async () => { await tx.delete(orders); };",
		].join("\n");

		expect(rulesOf(body)).toEqual(["write_without_where@1", "write_without_where@2", "write_without_where@3"]);
	});

	test("a write with a where, a map or cache delete and a dynamic key stay silent", () => {
		const body = [
			"export const a = (id: number) => db.update(orders).set({ status: 'void' }).where(eq(orders.id, id));",
			"export const b = (id: number) => db.delete(users).where(eq(users.id, id)).returning();",
			"export const c = (key: string) => cache.delete(key);",
			"const seen = new Map<string, number>();",
			"export const d = (key: string) => seen.delete(key);",
		].join("\n");

		expect(rulesOf(body)).toEqual([]);
	});
});

describe("mass_assignment", () => {
	test("values() or set() fed by a request body, a spread of it or its parsed json is reported", () => {
		const body = [
			"export const a = (req: Request) => db.insert(users).values(req.body);",
			"export const b = (req: Request) => db.update(users).set({ ...req.body, id: 1 }).where(eq(users.id, 1));",
			"export async function c(c: Context) {",
			"\tconst body = await c.req.json();",
			"\treturn db.insert(users).values(body);",
			"}",
			"export async function d(request: Request) {",
			"\tconst { profile } = await request.json();",
			"\treturn db.update(users).set(profile).where(eq(users.id, 1));",
			"}",
		].join("\n");

		expect(rulesOf(body)).toEqual(["mass_assignment@1", "mass_assignment@2", "mass_assignment@5", "mass_assignment@9"]);
	});

	test("a schema parse in between, picked fields or a validated hono body stay silent", () => {
		const body = [
			"export const a = (req: Request) => db.insert(users).values(insertUserSchema.parse(req.body));",
			"export async function b(c: Context) {",
			"\tconst input = v.parse(UserSchema, await c.req.json());",
			"\treturn db.insert(users).values(input);",
			"}",
			"export const c = (req: Request) => db.insert(users).values({ name: req.body.name, email: req.body.email });",
			"export const d = (c: Context) => db.insert(users).values(c.req.valid('json'));",
			"export const e = (data: NewUser) => db.insert(users).values(data);",
			"export const f = (req: Request) => headers.set(req.body);",
		].join("\n");

		expect(rulesOf(body)).toEqual([]);
	});
});

describe("like_unescaped_input", () => {
	test("like or ilike of a pattern built from a non constant is reported", () => {
		const body = [
			"export const a = (q: string) => db.select().from(users).where(ilike(users.name, `%#{q}%`));",
			'export const b = (q: string) => db.select().from(users).where(like(users.email, q + "%"));',
			"export const c = (q: string) => db.select().from(users).where(like(users.email, q));",
		].join("\n");

		expect(rulesOf(body)).toEqual(["like_unescaped_input@1", "like_unescaped_input@2", "like_unescaped_input@3"]);
	});

	test("an escaped input, a constant pattern or a const built from an escaped input stay silent", () => {
		const body = [
			"export const a = (q: string) => db.select().from(users).where(ilike(users.name, `%#{escapeLike(q)}%`));",
			'export const b = db.select().from(users).where(like(users.email, "%@example.com"));',
			"export function c(q: string) {",
			"\tconst pattern = `#{escapeLikePattern(q)}%`;",
			"\treturn db.select().from(users).where(ilike(users.name, pattern));",
			"}",
		].join("\n");

		expect(rulesOf(body)).toEqual([]);
	});
});

describe("limit_from_input", () => {
	test("limit or offset taken from the request query with no cap is reported", () => {
		const body = [
			"export const a = (req: Request) => db.select().from(orders).limit(Number(req.query.limit));",
			"export function b(c: Context) {",
			"\tconst offset = parseInt(c.req.query('offset') ?? '0', 10);",
			"\treturn db.select().from(orders).offset(offset);",
			"}",
			"export function d(url: URL) {",
			"\tconst size = Number(url.searchParams.get('size'));",
			"\treturn db.select().from(orders).limit(size);",
			"}",
		].join("\n");

		expect(rulesOf(body)).toEqual(["limit_from_input@1", "limit_from_input@4", "limit_from_input@8"]);
	});

	test("a capped value, a constant or a parameter stay silent", () => {
		const body = [
			"export const a = (req: Request) => db.select().from(orders).limit(Math.min(Number(req.query.limit), 100));",
			"export const b = db.select().from(orders).limit(50);",
			"export const c = (limit: number) => db.select().from(orders).limit(limit);",
			"export const d = (req: Request) => db.select().from(orders).limit(pageSchema.parse(req.query).limit);",
		].join("\n");

		expect(rulesOf(body)).toEqual([]);
	});
});
