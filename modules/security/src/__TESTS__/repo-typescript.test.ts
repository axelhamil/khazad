import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanSecurity } from "../services/security-scan.ts";

const REAL_TYPESCRIPT = Bun.resolveSync("@typescript/typescript6", import.meta.dir);
const WITH_API = `module.exports = require(${JSON.stringify(REAL_TYPESCRIPT)});`;
const VERSION_ONLY = 'module.exports = { version: "7.0.2", versionMajorMinor: "7.0" };';
const repos: string[] = [];

afterAll(() => {
	for (const repo of repos) rmSync(repo, { recursive: true, force: true });
});

interface FakePackage {
	folder: string;
	name: string;
	version: string;
	code: string;
}

const TYPESCRIPT_7: FakePackage = { folder: "typescript", name: "typescript", version: "7.0.2", code: VERSION_ONLY };
const COMPAT: FakePackage = {
	folder: "@typescript/typescript6",
	name: "@typescript/typescript6",
	version: "6.0.2",
	code: WITH_API,
};

function scanRepoWith(packages: FakePackage[]) {
	const repo = mkdtempSync(join(tmpdir(), "khazad-typescript-"));

	repos.push(repo);
	writeFileSync(join(repo, "package.json"), '{ "name": "app" }');
	writeFileSync(
		join(repo, "orders.ts"),
		'import { sql } from "drizzle-orm";\nexport const sorted = (by: string) => sql.raw(by);\n',
	);

	for (const { folder, name, version, code } of packages) {
		const dir = join(repo, "node_modules", folder);

		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version, main: "index.js" }));
		writeFileSync(join(dir, "index.js"), code);
	}

	return scanSecurity({ repo, paths: [repo], cwd: repo, tenantColumns: [] });
}

test.each([
	["next to typescript 7", [TYPESCRIPT_7, COMPAT]],
	["installed under the name typescript", [{ ...COMPAT, folder: "typescript" }]],
])("the code rules parse with the compatibility package %s", async (_, packages) => {
	const report = await scanRepoWith(packages);

	expect(report.findings.map((finding) => finding.rule)).toContain("sql_raw_dynamic");
	expect(report.typescript?.version).toBe("6.0.2");
});

test("typescript 7 alone leaves the code rules unchecked and names the package to install", async () => {
	const report = await scanRepoWith([TYPESCRIPT_7]);
	const unchecked = report.notChecked.find((entry) => entry.rules.includes("sql_raw_dynamic"));

	expect(unchecked?.reason).toContain("typescript 7.0.2 has no parser API");
	expect(unchecked?.reason).toContain("install @typescript/typescript6");
});
