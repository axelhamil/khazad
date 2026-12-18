import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readMigrations } from "../infrastructure/migration-files.ts";

let dir = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "khazad-migration-files-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function write(path: string, text = "SELECT 1;"): void {
	mkdirSync(dirname(join(dir, path)), { recursive: true });
	writeFileSync(join(dir, path), text);
}

function filesOf(): string[] {
	return readMigrations(dir, "/").map(({ file }) => file.slice(dir.length + 1));
}

describe("drizzle-kit migration folders", () => {
	test("the legacy journal sets the order, whatever the file names", () => {
		write("0000_a.sql");
		write("0001_b.sql");
		write(
			join("meta", "_journal.json"),
			JSON.stringify({
				entries: [
					{ idx: 1, tag: "0000_a" },
					{ idx: 0, tag: "0001_b" },
				],
			}),
		);

		expect(filesOf()).toEqual(["0001_b.sql", "0000_a.sql"]);
	});

	test("without a journal, flat .sql files and v1 <name>/migration.sql folders are read by name", () => {
		write(join("20261202_b", "migration.sql"));
		write(join("20261201_a", "migration.sql"));
		write(join("20261201_a", "snapshot.json"), "{}");

		expect(filesOf()).toEqual([join("20261201_a", "migration.sql"), join("20261202_b", "migration.sql")]);
	});

	test("a folder without migrations or a journal without entries is a usage error", () => {
		expect(() => filesOf()).toThrow("no .sql migration");

		write(join("meta", "_journal.json"), "{}");

		expect(() => filesOf()).toThrow("no entries array");
	});
});
