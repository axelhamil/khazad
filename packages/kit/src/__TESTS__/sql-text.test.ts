import { describe, expect, test } from "bun:test";
import { rowLocks, splitStatements, statementEffect, tokenize, upperWords } from "../sql-text.ts";

function statementWords(sql: string): string[][] {
	return splitStatements(tokenize(sql)).map(upperWords);
}

describe("tokenize", () => {
	test("a line comment ends at a lone carriage return, as in the PostgreSQL lexer", () => {
		expect(statementWords("CREATE TABLE t(id int); -- note\rCOMMIT;\n")).toEqual([
			["CREATE", "TABLE", "T", "ID", "INT"],
			["COMMIT"],
		]);
	});

	test("a line comment still hides the rest of its line", () => {
		expect(statementWords("SELECT 1 -- ; COMMIT\n")).toEqual([["SELECT"]]);
	});

	test.each(["$é$", "$_é1$", "$Ω$", "$a\u00e9$"])(
		"a dollar-quote tag %s with non-ASCII letters is one literal, as in PostgreSQL",
		(tag) => {
			expect(statementWords(`SELECT ${tag} $$ ${tag}; COMMIT; SELECT $$x$$;`)).toEqual([
				["SELECT"],
				["COMMIT"],
				["SELECT"],
			]);
		},
	);

	test("a tag cannot start with a digit: $1 stays a parameter", () => {
		expect(tokenize("SELECT $1$").map((item) => item.kind)).toEqual(["word", "param", "symbol"]);
	});

	test.each(["\u00a0", "\u2003", "\u3000", "\ufeff"])(
		"a Unicode space (%#) starts an identifier as in PostgreSQL, only [ \\t\\n\\r\\f\\v] are blanks",
		(space) => {
			expect(statementWords(`SELECT 1 AS ${space}$$; COMMIT; SELECT 1 AS ${space}$$`)).toEqual([
				["SELECT", "AS", `${space}$$`],
				["COMMIT"],
				["SELECT", "AS", `${space}$$`],
			]);
		},
	);

	test("form feed and vertical tab are blanks", () => {
		expect(statementWords("SELECT\f1\v;")).toEqual([["SELECT"]]);
	});
});

describe("splitStatements", () => {
	test("a semicolon inside parentheses does not end the statement (multi-action rule)", () => {
		expect(
			statementWords(
				"CREATE RULE r AS ON INSERT TO t DO ALSO (INSERT INTO a VALUES (1); INSERT INTO b VALUES (2)); SELECT 1;",
			),
		).toEqual([
			[
				"CREATE",
				"RULE",
				"R",
				"AS",
				"ON",
				"INSERT",
				"TO",
				"T",
				"DO",
				"ALSO",
				"INSERT",
				"INTO",
				"A",
				"VALUES",
				"INSERT",
				"INTO",
				"B",
				"VALUES",
			],
			["SELECT"],
		]);
	});

	test("a BEGIN ATOMIC body of CREATE FUNCTION or PROCEDURE is one statement, CASE ... END inside included", () => {
		const sql = `CREATE OR REPLACE FUNCTION f(x int) RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT CASE WHEN x > 0 THEN 1 ELSE 0 END; SELECT 2; END;
			CREATE PROCEDURE p() LANGUAGE sql BEGIN ATOMIC INSERT INTO a VALUES (1); END; COMMIT;`;

		expect(statementWords(sql).map((words) => words.slice(0, 4))).toEqual([
			["CREATE", "OR", "REPLACE", "FUNCTION"],
			["CREATE", "PROCEDURE", "P", "LANGUAGE"],
			["COMMIT"],
		]);
	});

	test("a stray closing parenthesis or a BEGIN outside a function body never hides what follows", () => {
		expect(statementWords("SELECT 1); COMMIT; BEGIN; SELECT 1;")).toEqual([
			["SELECT"],
			["COMMIT"],
			["BEGIN"],
			["SELECT"],
		]);
	});

	test.each([
		"CREATE FUNCTION f(begin int) RETURNS int LANGUAGE sql AS 'select 1'; COMMIT; SELECT 1",
		"CREATE FUNCTION f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1 AS begin; END; COMMIT; SELECT 1",
		"CREATE FUNCTION begin() RETURNS int LANGUAGE sql AS 'select 1'; COMMIT; SELECT 1",
		"CREATE PROCEDURE p() LANGUAGE sql BEGIN ATOMIC SELECT 1 AS case; END; COMMIT; SELECT 1",
		"CREATE OR REPLACE FUNCTION f() RETURNS TABLE(begin int) LANGUAGE sql AS 'select 1'; COMMIT; SELECT 1",
		"CREATE FUNCTION f(x int DEFAULT (CASE WHEN true THEN 1 END)) RETURNS int LANGUAGE sql AS 'select 1'; COMMIT",
		"CREATE FUNCTION f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1 AS end; END; COMMIT",
	])("begin, case and end count only as block keywords of a BEGIN ATOMIC body: %s", (sql) => {
		expect(statementWords(sql).map((words) => words[0])).toEqual(
			sql.endsWith("SELECT 1") ? ["CREATE", "COMMIT", "SELECT"] : ["CREATE", "COMMIT"],
		);
	});
});

describe("statementEffect", () => {
	const effectOf = (sql: string) => statementEffect(splitStatements(tokenize(sql))[0] ?? []);

	test.each([
		"SELECT 1 AS delete",
		"SELECT update, insert FROM history",
		"SELECT 'DELETE FROM a' -- FOR UPDATE",
		"WITH recent AS (SELECT * FROM a) SELECT * FROM recent",
		"(SELECT 1) UNION (SELECT 2)",
	])("%s reads", (sql) => {
		expect(effectOf(sql)).toBe("read");
	});

	test.each([
		"SELECT * FROM a FOR UPDATE",
		"SELECT * FROM a FOR NO KEY UPDATE SKIP LOCKED",
		"SELECT * FROM a FOR SHARE",
		"SELECT * FROM a FOR KEY SHARE OF a",
		"WITH picked AS (SELECT id FROM a LIMIT 1 FOR UPDATE) SELECT * FROM picked",
	])("%s locks rows", (sql) => {
		expect(effectOf(sql)).toBe("lock");
	});

	test.each([
		"INSERT INTO a VALUES (1)",
		"update a set b = 1",
		"DELETE FROM a",
		"MERGE INTO a USING b ON a.id = b.id WHEN MATCHED THEN DELETE",
		"WITH gone AS (DELETE FROM a RETURNING *) SELECT * FROM gone",
		"WITH gone AS MATERIALIZED (DELETE FROM a RETURNING *) SELECT * FROM gone",
		"WITH picked AS (SELECT id FROM a FOR UPDATE) UPDATE a SET b = 1 FROM picked WHERE a.id = picked.id",
	])("%s writes", (sql) => {
		expect(effectOf(sql)).toBe("write");
	});
});

test("rowLocks lists each lock clause up to the end of its query, LIMIT left out", () => {
	const sql =
		"WITH a AS (SELECT 1 FROM t FOR UPDATE OF t SKIP LOCKED) SELECT 1 FROM u FOR NO KEY UPDATE FOR SHARE LIMIT 1";

	expect(rowLocks(tokenize(sql))).toEqual(["FOR UPDATE OF T SKIP LOCKED", "FOR NO KEY UPDATE", "FOR SHARE"]);
});
