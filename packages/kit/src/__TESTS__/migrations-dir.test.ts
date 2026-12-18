import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageError } from "../errors.ts";
import { journalTags, migrationFolders } from "../migrations-dir.ts";

let dir = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "khazad-migrations-"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function journal(entries: unknown): string {
	mkdirSync(join(dir, "meta"), { recursive: true });
	writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify({ entries }));

	return join(dir, "meta", "_journal.json");
}

test("journal tags come in idx order, whatever the order of the file", () => {
	const path = journal([
		{ idx: 1, tag: "0001_b" },
		{ idx: 0, tag: "0000_a" },
		{ idx: 2, tag: "0002_c" },
	]);

	expect(journalTags(path)).toEqual(["0000_a", "0001_b", "0002_c"]);
});

test("a missing journal or one with no entries array reads as undefined, bad JSON is a usage error", () => {
	expect(journalTags(join(dir, "meta", "_journal.json"))).toBeUndefined();
	expect(journalTags(journal("nope"))).toBeUndefined();

	writeFileSync(join(dir, "meta", "_journal.json"), "{");

	expect(() => journalTags(join(dir, "meta", "_journal.json"))).toThrow(UsageError);
});

test("migration folders are the ones holding a migration.sql, in text order", () => {
	for (const name of ["20250102_b", "20250101_a", "stray"]) mkdirSync(join(dir, name));

	for (const name of ["20250102_b", "20250101_a"]) writeFileSync(join(dir, name, "migration.sql"), "SELECT 1;");

	expect(migrationFolders(dir)).toEqual(["20250101_a", "20250102_b"]);
	expect(migrationFolders(join(dir, "absent"))).toEqual([]);
});
