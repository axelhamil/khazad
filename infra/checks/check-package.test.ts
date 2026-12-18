import { describe, expect, test } from "bun:test";
import { installScriptProblems, packedFileProblems, publishWorkflowProblems } from "./check-package.ts";

const GOOD_FILES = [
	"package.json",
	"khazad.js",
	"mcp.js",
	"opencode-plugin.js",
	"bin/khazad",
	"README.md",
	"licenses/zod.txt",
	"LICENSE",
	"tools/agents/generated/claude/sql-optimizer.md",
	"docs/rules/seq_scan.md",
];

describe("packedFileProblems", () => {
	test("passes a tarball with the bundle, the adapters and the fiches", () => {
		expect(packedFileProblems(GOOD_FILES)).toEqual([]);
	});

	test("reports the missing adapters, fiches, licences, MCP server and OpenCode plugin", () => {
		expect(packedFileProblems(["package.json", "khazad.js"])).toEqual([
			"tools/agents/generated is missing from the tarball",
			"docs/rules is missing from the tarball",
			"licenses is missing from the tarball",
			"mcp.js is missing from the tarball",
			"opencode-plugin.js is missing from the tarball",
			"bin/khazad is missing from the tarball",
		]);
	});

	test("reports tests, fixtures, sources and .superpowers that leaked in", () => {
		const leaked = [
			"apps/cli/src/__TESTS__/install.test.ts",
			"fixtures/seed-orders.sql",
			".superpowers/notes.md",
			"src/main.ts",
		];

		expect(packedFileProblems([...GOOD_FILES, ...leaked])).toEqual(
			leaked.map((path) => `${path} must not be in the tarball`),
		);
	});
});

describe("publishWorkflowProblems", () => {
	const OIDC = "permissions:\n  id-token: write\n  contents: read\nsteps:\n  - run: npm publish\n";

	test("passes a publish job with id-token and no npm token", () => {
		expect(publishWorkflowProblems(OIDC)).toEqual([]);
	});

	test("requires id-token: write and an npm publish", () => {
		expect(publishWorkflowProblems("steps:\n  - run: echo hi\n")).toEqual([
			"release.yml lacks `id-token: write`",
			"release.yml never runs `npm publish`",
		]);
	});

	test("refuses any npm token", () => {
		expect(publishWorkflowProblems(`${OIDC}  env:\n    NODE_AUTH_TOKEN: \${{ secrets.NPM_TOKEN }}\n`)).toEqual([
			"release.yml references an npm token (NODE_AUTH_TOKEN)",
			"release.yml references an npm token (NPM_TOKEN)",
		]);
	});
});

describe("installScriptProblems", () => {
	test("passes when the README pins the sha256 of the script", () => {
		expect(installScriptProblems("pin: abc123  install.sh", "abc123")).toEqual([]);
	});

	test("reports a README pinning another checksum", () => {
		expect(installScriptProblems("pin: old999  install.sh", "abc123")).toEqual([
			"README.md must pin the sha256 of scripts/install.sh: abc123",
		]);
	});
});
