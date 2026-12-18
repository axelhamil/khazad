import { describe, expect, test } from "bun:test";
import { DRIZZLE_ORM_ADVISORIES } from "../domain/drizzle-orm-advisories.ts";
import { matchingAdvisories } from "../services/advisories.ts";

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

describe("the committed drizzle-orm advisory table", () => {
	test("has a sound shape: GHSA id, CVE id, https source, summary, ordered semver ranges", () => {
		for (const { id, cve, source, summary, ranges } of DRIZZLE_ORM_ADVISORIES) {
			expect(id).toMatch(/^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/);
			expect(cve).toMatch(/^CVE-\d{4}-\d{4,}$/);
			expect(source).toMatch(/^https:\/\/\S+$/);
			expect(summary.trim()).not.toBe("");
			expect(ranges).not.toBeEmpty();

			for (const { introduced, fixed } of ranges) {
				expect(introduced).toMatch(VERSION);
				expect(fixed).toMatch(VERSION);
				expect(Bun.semver.order(introduced, fixed)).toBe(-1);
			}
		}
	});
});

describe("matchingAdvisories", () => {
	test("a version inside a range matches, the fixed version and later do not", () => {
		const ids = (version: string) =>
			matchingAdvisories(version, DRIZZLE_ORM_ADVISORIES).map((advisory) => advisory.cve);

		expect(ids("0.45.1")).toEqual(["CVE-2026-39356"]);
		expect(ids("0.30.10")).toEqual(["CVE-2026-39356"]);
		expect(ids("1.0.0-beta.5")).toEqual(["CVE-2026-39356"]);
		expect(ids("0.45.2")).toEqual([]);
		expect(ids("1.0.0-beta.20")).toEqual([]);
		expect(ids("1.0.0-beta.1")).toEqual([]);
		expect(ids("1.0.0")).toEqual([]);
	});
});
