import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findPackageRoot } from "../package-root.ts";

const dirs: string[] = [];

afterAll(() => {
	for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("findPackageRoot", () => {
	test("finds the checkout root from a source folder", () => {
		expect(findPackageRoot(import.meta.dir)).toBe(resolve(import.meta.dir, "..", "..", "..", ".."));
	});

	test("finds the package root from the folder of a bundle that sits at it", () => {
		const root = mkdtempSync(join(tmpdir(), "khazad-package-root-"));
		dirs.push(root);
		mkdirSync(join(root, "tools", "agents", "generated"), { recursive: true });

		expect(findPackageRoot(root)).toBe(root);
	});

	test("takes the nearest root when an outer folder holds one too", () => {
		const outer = mkdtempSync(join(tmpdir(), "khazad-package-root-"));
		dirs.push(outer);
		const inner = join(outer, "node_modules", "khazad");
		mkdirSync(join(outer, "tools", "agents", "generated"), { recursive: true });
		mkdirSync(join(inner, "tools", "agents", "generated"), { recursive: true });

		expect(findPackageRoot(inner)).toBe(inner);
	});

	test("fails with a clear message when no root is above", () => {
		const lone = mkdtempSync(join(tmpdir(), "khazad-package-root-"));
		dirs.push(lone);

		expect(() => findPackageRoot(lone)).toThrow("tools/agents/generated");
	});
});
