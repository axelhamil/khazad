import { describe, expect, test } from "bun:test";
import ts from "@typescript/typescript6";
import { scanSource } from "../services/code-scan.ts";

const IMPORTS = 'import { eq, sql } from "drizzle-orm";\nimport { db } from "./db";\n';

function code(text: string): string {
	return text.replaceAll("#{", "${");
}

function rulesOf(body: string): string[] {
	return scanSource(ts, "repo.ts", code(`${IMPORTS}${body}`)).map((hit) => `${hit.rule}@${hit.line - 2}`);
}

describe("sql_raw_dynamic", () => {
	test("sql.raw of a parameter, an untagged template or a concatenation is reported at its line", () => {
		const body = [
			"export const a = (sort: string) => sql.raw(sort);",
			"export const b = (dir: string) => sql`order by #{sql.raw(`created_at #{dir}`)}`;",
			'export const c = (col: string) => sql.raw("lower(" + col + ")");',
		].join("\n");

		expect(rulesOf(body)).toEqual(["sql_raw_dynamic@1", "sql_raw_dynamic@2", "sql_raw_dynamic@3"]);
	});

	test("an aliased drizzle sql import is followed", () => {
		const source = 'import { sql as q } from "drizzle-orm";\nexport const a = (x: string) => q.raw(x);\n';

		expect(scanSource(ts, "a.ts", source).map((hit) => hit.rule)).toEqual(["sql_raw_dynamic"]);
	});

	test("literals, constants, ternaries of literals and lookups in constant tables stay silent", () => {
		const body = [
			'const COLUMN = "created_at";',
			"const ORDER = `#{COLUMN} desc`;",
			'const SORTS = { newest: "created_at desc", oldest: "created_at asc" } as const;',
			'const DIRS = ["asc", "desc"] as const;',
			'export const a = sql.raw("now()");',
			"export const b = sql.raw(`interval '1 day'`);",
			"export const c = sql.raw(ORDER);",
			'export const d = (asc: boolean) => sql.raw(asc ? "asc" : "desc");',
			"export const e = (key: keyof typeof SORTS) => sql.raw(SORTS[key]);",
			"export const f = (i: 0 | 1) => sql.raw(DIRS[i]);",
			'export const g = sql.raw(COLUMN + " desc");',
		].join("\n");

		expect(rulesOf(body)).toEqual([]);
	});

	test("raw() of another library is not drizzle's", () => {
		const source = 'import knex from "knex";\nexport const a = (x: string) => knex.raw(x);\n';

		expect(scanSource(ts, "a.ts", source)).toEqual([]);
	});

	test("a let or a parameter shadowing a constant name is not static", () => {
		const body = ['let column = "id";', "export const a = sql.raw(column);"].join("\n");

		expect(rulesOf(body)).toEqual(["sql_raw_dynamic@2"]);
	});
});

describe("sql_identifier_dynamic", () => {
	test("sql.identifier of a variable is reported, of a literal or constant it is not", () => {
		const body = [
			'const TABLE = "users";',
			"export const a = (table: string) => sql`select * from #{sql.identifier(table)}`;",
			'export const b = sql`select * from #{sql.identifier("users")}`;',
			"export const c = sql`select * from #{sql.identifier(TABLE)}`;",
		].join("\n");

		expect(rulesOf(body)).toEqual(["sql_identifier_dynamic@2"]);
	});
});

describe("execute_dynamic_string", () => {
	test("execute of an untagged template or a concatenation with a variable is reported", () => {
		const body = [
			"export const a = (id: string) => db.execute(`select * from users where id = '#{id}'`);",
			'export const b = (id: string) => db.execute("delete from users where id = " + id);',
		].join("\n");

		expect(rulesOf(body)).toEqual(["execute_dynamic_string@1", "execute_dynamic_string@2"]);
	});

	test("execute of a sql`` template, a literal or a prepared query stays silent", () => {
		const body = [
			"export const a = (id: string) => db.execute(sql`select * from users where id = #{id}`);",
			'export const b = db.execute("select 1");',
			'export const c = db.execute(`select #{"1"}`);',
			"export const d = (id: number) => db.select().from(users).where(eq(users.id, id)).execute();",
			'export const e = (id: number) => prepared.execute({ id: sql.placeholder("id") });',
		].join("\n");

		expect(rulesOf(body)).toEqual([]);
	});
});

describe("sql_string_concatenation", () => {
	test("a SQL statement built by concatenation or an untagged template is reported once", () => {
		const body = [
			'export const a = (t: string) => "select id, name from " + t + " where id = 1";',
			"export const b = (id: string) => `update users set name = 'x' where id = #{id}`;",
			"export const c = (email: string) => `select * from users where email = '#{email}'`;",
		].join("\n");

		expect(rulesOf(body)).toEqual([
			"sql_string_concatenation@1",
			"sql_string_concatenation@2",
			"sql_string_concatenation@3",
		]);
	});

	test("messages, tagged templates and static SQL text stay silent", () => {
		const body = [
			"export const a = (id: string) => `user #{id} not found`;",
			"export const b = (list: string) => `Select an option from #{list}`;",
			'export const c = (name: string) => "hello " + name;',
			"export const d = (id: string) => sql`select * from users where id = #{id}`;",
			'export const e = (a: string) => sql`select #{"x" + a} from t`;',
			'export const f = "select * from users " + "where id = 1";',
			"export const g = (step: string) => `could not update #{step}, set it again`;",
		].join("\n");

		expect(rulesOf(body)).toEqual([]);
	});

	test("a concatenation passed to execute is reported by execute only", () => {
		expect(rulesOf('export const a = (id: string) => db.execute("select * from t where id = " + id);')).toEqual([
			"execute_dynamic_string@1",
		]);
	});
});
