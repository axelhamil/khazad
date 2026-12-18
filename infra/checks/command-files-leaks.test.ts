import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findLeaks } from "./check-leaks.ts";
import { trackedFiles } from "./tracked-files.ts";

const ROOT = join(import.meta.dir, "..", "..");
const COMMAND_FILES = trackedFiles(ROOT, ["tools/agents/commands", "tools/agents/generated/commands"]);
const HASHES = new Set(
	readFileSync(join(import.meta.dir, "leaks.sha256"), "utf8")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "" && !line.startsWith("#")),
);

describe("command sources and generated commands", () => {
	test("exist: three commands in three harnesses and their sources", () => {
		expect(COMMAND_FILES.length).toBe(3 * 2 + 3 * 3);
	});

	test("hold no personal path, private name or secret", () => {
		expect(findLeaks(ROOT, COMMAND_FILES, HASHES)).toEqual([]);
	});

	test("never name a home directory", () => {
		const text = COMMAND_FILES.map((file) => readFileSync(join(ROOT, file), "utf8")).join("\n");

		expect(text).not.toMatch(/\/home\/|\/Users\/|\.dotfiles/);
	});
});
