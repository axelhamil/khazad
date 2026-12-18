import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, write } from "bun";
import { trackedFiles } from "./tracked-files.ts";

let root = "";

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "khazad-tracked-"));
	await Promise.all(["kept.md", "deleted.md", "notes.txt"].map((path) => write(join(root, path), "x\n")));
	spawnSync(["git", "init", "-q"], { cwd: root });
	spawnSync(["git", "add", "kept.md", "deleted.md", "notes.txt"], { cwd: root });
	await unlink(join(root, "deleted.md"));
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("trackedFiles", () => {
	test("lists tracked files still on disk, so a check never reads a file deleted before its commit", () => {
		expect(trackedFiles(root).sort()).toEqual(["kept.md", "notes.txt"]);
	});

	test("narrows the list by pathspec", () => {
		expect(trackedFiles(root, ["*.md"])).toEqual(["kept.md"]);
	});
});
