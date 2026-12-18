import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageError } from "@packages/kit/errors";
import { readCandidateIndexes } from "../services/query-input.ts";

describe("candidate indexes", () => {
	test("--index-file gives the DDL of the file, next to --index", () => {
		const dir = mkdtempSync(join(tmpdir(), "khazad-index-file-"));

		writeFileSync(join(dir, "i.sql"), "CREATE INDEX ON t (b)\n");

		const indexes = readCandidateIndexes({ index: ["CREATE INDEX ON t (a)"], "index-file": ["i.sql"] }, dir);

		rmSync(dir, { recursive: true, force: true });

		expect(indexes).toEqual(["CREATE INDEX ON t (a)", "CREATE INDEX ON t (b)"]);
	});

	test("a missing file is a usage error", () => {
		expect(() => readCandidateIndexes({ "index-file": ["missing.sql"] }, tmpdir())).toThrow(UsageError);
	});
});
