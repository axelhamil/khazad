import { describe, expect, test } from "bun:test";
import { parseFailOn } from "../exit.ts";

const none = () => [];

function finding(rule: string) {
	return { rule, hint: "" };
}

describe("--fail-on by security severity", () => {
	test("high fails on a rule scored 7.0 or more, not on a medium one nor a plan rule", () => {
		const failOn = parseFailOn("high", none);

		expect(failOn([finding("sql_raw_dynamic")])).toBe(true);
		expect(failOn([finding("rls_disabled")])).toBe(true);
		expect(failOn([finding("public_table_grant"), finding("seq_scan_selective_filter")])).toBe(false);
	});

	test("critical keeps only 9.0 and more, low takes every security rule", () => {
		expect(parseFailOn("critical", none)([finding("app_role_bypass_rls")])).toBe(false);
		expect(parseFailOn("critical", none)([finding("app_role_superuser")])).toBe(true);
		expect(parseFailOn("low", none)([finding("sensitive_column_plain_text")])).toBe(true);
		expect(parseFailOn("low", none)([finding("n_plus_one")])).toBe(false);
	});

	test("an unknown value names the bands in its usage error", () => {
		expect(() => parseFailOn("severe", none)).toThrow(/critical, high, medium, low/);
	});
});
