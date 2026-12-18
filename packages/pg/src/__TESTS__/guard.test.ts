import { describe, expect, test } from "bun:test";
import { assertLocalDatabase, assertSafeSql } from "../guard.ts";

const NOT_LOCAL = /not local/;
const REDIRECT = /redirect/;

describe("assertLocalDatabase", () => {
	test.each([
		"postgres://u:p@localhost:5432/app",
		"postgres://u:p@LOCALHOST:5432/app",
		"postgres://u:p@127.0.0.1:5432/app",
		"postgres://u:p@127.10.200.3:5432/app",
		"postgres://u:p@[::1]:5432/app",
		"postgres://u:p@db:5432/app",
		"postgres://u:p@pg-18_test:5432/app",
		"postgres:///app?host=/var/run/postgresql",
		"postgres://u:p@localhost:5432/app?sslmode=disable&port=5433",
	])("accepts %s", (url) => {
		expect(() => assertLocalDatabase(url)).not.toThrow();
	});

	test.each([
		"postgres://u:p@2886795270:5432/app",
		"postgres://u:p@0xac110006:5432/app",
		"postgres://u:p@0254.0021.0.06:5432/app",
		"postgres://u:p@0177.0.0.1:5432/app",
		"postgres://u:p@127.0.0.256:5432/app",
		"postgres://u:p@[::ffff:172.17.0.6]:5432/app",
		"postgres://u:p@[2001:db8::1]:5432/app",
		"postgres://u:p@localhost,10.0.0.5:5432/app",
		"postgres://u:p@%31%30.0.0.5:5432/app",
		"postgres://u:p@10.0.0.5:5432/app",
	])("refuses the remote host of %s", (url) => {
		expect(() => assertLocalDatabase(url)).toThrow(NOT_LOCAL);
	});

	test.each([
		"postgres://u:p@localhost:1/app?host=172.17.0.6&port=5432",
		"postgres://u:p@localhost:1/app?HOST=172.17.0.6",
		"postgres://u:p@localhost/app?hostaddr=172.17.0.6",
		"postgres://u:p@localhost/app?service=remote",
		"postgres://u:p@localhost/app?servicefile=/tmp/pg_service.conf",
		"postgres:///app?host=/var/run/postgresql,10.0.0.5",
		"postgres:///app?host=/var/run/postgresql&host=10.0.0.5",
	])("refuses a parameter that redirects the host in %s", (url) => {
		expect(() => assertLocalDatabase(url)).toThrow(REDIRECT);
	});
});

describe("assertSafeSql", () => {
	test.each([
		"SET standard_conforming_strings = off",
		"SET LOCAL standard_conforming_strings TO off",
		"RESET standard_conforming_strings",
		"SELECT set_config('standard_conforming_strings', 'off', true)",
		"UPDATE pg_settings SET setting = 'off' WHERE name = 'standard_conforming_strings'",
		"SET backslash_quote = on",
		"ALTER DATABASE app SET standard_conforming_strings = off",
	])("refuses %s, which changes how the server reads string literals", (sql) => {
		expect(() => assertSafeSql(sql, "--setup s.sql")).toThrow(/standard_conforming_strings/);
	});

	test("refuses a COMMIT after a line comment ended by a lone carriage return", () => {
		expect(() => assertSafeSql("CREATE TABLE t(id int); -- note\rCOMMIT;\n", "--setup s.sql")).toThrow(
			/transaction control/,
		);
	});

	test.each([
		"SET client_encoding = 'SJIS'",
		"SET LOCAL client_encoding TO 'BIG5'",
		"RESET client_encoding",
		"SET NAMES 'SJIS'",
		"SET SESSION NAMES 'GBK'",
		"SELECT set_config('client_encoding', 'SJIS', true)",
		"ALTER ROLE app SET client_encoding = 'SJIS'",
	])("refuses %s, which changes the encoding the server reads the next statements in", (sql) => {
		expect(() => assertSafeSql(sql, "--setup s.sql")).toThrow(/client_encoding/);
	});
});

describe("URL parameters", () => {
	test.each([
		"postgres://u:p@localhost/app?client_encoding=SJIS",
		"postgres://u:p@localhost/app?options=-c%20client_encoding%3DSJIS",
		"postgres://u:p@localhost/app?standard_conforming_strings=off",
		"postgres://u:p@localhost/app?search_path=evil",
	])("refuses %s: only connection parameters pass, never a server setting", (url) => {
		expect(() => assertLocalDatabase(url)).toThrow(/not allowed/);
	});

	test.each([
		"postgres://u:p@localhost/app?sslmode=require&application_name=x&connect_timeout=5",
		"postgres://u:p@localhost/app?user=a&password=b&port=5433",
	])("accepts %s", (url) => {
		expect(() => assertLocalDatabase(url)).not.toThrow();
	});
});
