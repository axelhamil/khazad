import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findDrizzleConfigs } from "../services/drizzle-configs.ts";

let root = "";

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "khazad-drizzle-configs-"));
	mkdirSync(join(root, ".git"));
	mkdirSync(join(root, "app"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("findDrizzleConfigs", () => {
	test.each(["ts", "js", "mjs", "cjs", "json"])("reads drizzle.config.%s", (extension) => {
		const path = join(root, `drizzle.config.${extension}`);

		writeFileSync(path, '{ "schema": "./src/schema.ts", "casing": "snake_case" }');

		expect(findDrizzleConfigs(root)).toMatchObject([{ path, schema: "./src/schema.ts", casing: "snake_case" }]);
	});

	test("lists the configs up to the git root, closest first", () => {
		const closest = join(root, "app", "drizzle.config.cjs");
		const atRoot = join(root, "drizzle.config.ts");

		for (const path of [atRoot, closest]) writeFileSync(path, "{}");

		expect(findDrizzleConfigs(join(root, "app")).map(({ path }) => path)).toEqual([closest, atRoot]);
	});
});
