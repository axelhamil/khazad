import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { write } from "bun";
import { findUndocumented, saysMoreThanName } from "./check-kit-jsdoc.ts";

const TSCONFIG = JSON.stringify({
	compilerOptions: { strict: true, module: "Preserve", moduleResolution: "bundler", allowImportingTsExtensions: true },
	include: ["src/**/*.ts"],
});

const FIXTURE: Record<string, string> = {
	"packages/kit/package.json": JSON.stringify({
		exports: { "./things": "./src/things.ts", "./base.json": "./b.json" },
	}),
	"packages/kit/tsconfig.json": TSCONFIG,
	"packages/kit/src/things.ts": [
		'export { reexported } from "./other.ts";',
		"/** Answers once, so a caller never computes it twice. */",
		"export function documented(): number {",
		"\treturn 42;",
		"}",
		"",
		"export function undocumented(): number {",
		"\treturn 0;",
		"}",
		"",
		"/** The restated. */",
		"export const restated = 2;",
		"",
		"const internal = 3;",
		"",
		"export type Internal = typeof internal;",
	].join("\n"),
	"packages/kit/src/other.ts": "export const reexported = 1;\n",
	"modules/alpha/package.json": JSON.stringify({ exports: { "./alpha.module": "./src/alpha.module.ts" } }),
	"modules/alpha/tsconfig.json": TSCONFIG,
	"modules/alpha/src/alpha.module.ts": "export function createAlphaCommands(): string[] {\n\treturn [];\n}\n",
	"packages/config/package.json": JSON.stringify({ files: ["base.json"] }),
};

let root = "";

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "khazad-kit-jsdoc-"));
	await Promise.all(Object.entries(FIXTURE).map(([path, content]) => write(join(root, path), content)));
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

/** Building the TypeScript program on a cold CI runner takes several seconds, over bun test's 5 s default. */
const TYPESCRIPT_PROGRAM_TIMEOUT_MS = 60_000;

describe("check-kit-jsdoc", () => {
	test(
		"fails on an exported function of packages/* without JSDoc and passes with one",
		() => {
			const missing = findUndocumented(root).map(({ file, line, symbol }) => ({
				file: file.slice(root.length + 1),
				line,
				symbol,
			}));

			expect(missing).toEqual([
				{ file: "modules/alpha/src/alpha.module.ts", line: 1, symbol: "createAlphaCommands" },
				{ file: "packages/kit/src/other.ts", line: 1, symbol: "reexported" },
				{ file: "packages/kit/src/things.ts", line: 7, symbol: "undocumented" },
				{ file: "packages/kit/src/things.ts", line: 12, symbol: "restated" },
				{ file: "packages/kit/src/things.ts", line: 16, symbol: "Internal" },
			]);
		},
		TYPESCRIPT_PROGRAM_TIMEOUT_MS,
	);

	test.each([
		["", "systemClock", false],
		["The system clock.", "systemClock", false],
		["The scratches.", "scratch", false],
		["TODO", "systemClock", false],
		["Reads the wall clock, never a monotonic one.", "systemClock", true],
	])("judges %p on %p as documented: %p", (comment, name, expected) => {
		expect(saysMoreThanName(comment, name)).toBe(expected);
	});
});
