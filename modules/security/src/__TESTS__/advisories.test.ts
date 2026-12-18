import { describe, expect, test } from "bun:test";
import { type Advisory, DRIZZLE_ORM_ADVISORIES } from "../domain/drizzle-orm-advisories.ts";
import { advisoryProblems, matchingAdvisories } from "../services/advisories.ts";

const SOUND: Advisory = {
	id: "GHSA-gpj5-g38j-94v9",
	cve: "CVE-2026-39356",
	summary: "SQL injection via improperly escaped SQL identifiers",
	source: "https://github.com/advisories/GHSA-gpj5-g38j-94v9",
	ranges: [{ introduced: "0.0.0", fixed: "0.45.2" }],
};

describe("the committed drizzle-orm advisory table", () => {
	test("has a sound shape", () => {
		expect(advisoryProblems(DRIZZLE_ORM_ADVISORIES)).toEqual([]);
	});

	test("rejects an entry without an https source URL", () => {
		expect(advisoryProblems([{ ...SOUND, source: "" }])).toEqual([
			"GHSA-gpj5-g38j-94v9: the source must be an https URL",
		]);
	});

	test("rejects an inverted range", () => {
		expect(advisoryProblems([{ ...SOUND, ranges: [{ introduced: "0.45.2", fixed: "0.30.0" }] }])).toEqual([
			"GHSA-gpj5-g38j-94v9: range 0.45.2 to 0.30.0 is inverted or empty",
		]);
	});

	test("rejects a version that is no semver", () => {
		expect(advisoryProblems([{ ...SOUND, ranges: [{ introduced: "0", fixed: "0.45.2" }] }])).toEqual([
			'GHSA-gpj5-g38j-94v9: "0" is no semver version',
		]);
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
