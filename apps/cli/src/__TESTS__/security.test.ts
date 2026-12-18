import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { at, FIXTURES, listAt } from "@packages/test/helpers";

const MAIN = join(import.meta.dir, "..", "main.ts");
const EVAL_APP = join(FIXTURES, "eval", "drizzle-app");
const VULNERABLE_APP = join(FIXTURES, "eval", "vulnerable-drizzle-app");
const RAW_DYNAMIC = join(EVAL_APP, "src", "security", "raw-dynamic.ts");

interface Run {
	code: number;
	stdout: string;
	stderr: string;
}

async function khazad(args: string[]): Promise<Run> {
	const child = Bun.spawn(["bun", MAIN, ...args], { cwd: FIXTURES, stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);

	return { code, stdout, stderr };
}

describe("security", () => {
	test("--sarif reports sql.raw of a parameter at its line, relative to the git root, ranked as security", async () => {
		const run = await khazad(["security", "--repo", EVAL_APP, "--path", RAW_DYNAMIC, "--sarif"]);
		const log = JSON.parse(run.stdout);
		const results = listAt(log, "runs", 0, "results");
		const rule = listAt(log, "runs", 0, "tool", "driver", "rules").find((item) => at(item, "id") === "sql_raw_dynamic");

		expect(run.code).toBe(0);
		expect(results.map((result) => at(result, "ruleId"))).toEqual(["sql_raw_dynamic"]);
		expect(at(results[0], "locations", 0, "physicalLocation", "artifactLocation", "uri")).toBe(
			"fixtures/eval/drizzle-app/src/security/raw-dynamic.ts",
		);
		expect(at(results[0], "locations", 0, "physicalLocation", "region", "startLine")).toBe(9);
		expect(at(rule, "properties", "security-severity")).toBe("9.0");
	});

	test("a vulnerable drizzle-orm is located on its package.json line and trips --fail-on", async () => {
		const run = await khazad(["security", "--repo", VULNERABLE_APP, "--json", "--fail-on", "any"]);
		const envelope = parseEnvelope(JSON.parse(run.stdout));

		expect(run.code).toBe(1);
		expect(envelope.ok).toBe(true);
		expect(listAt(envelope, "result", "findings").map((finding) => at(finding, "location"))).toEqual([
			{ file: "eval/vulnerable-drizzle-app/package.json", line: 6 },
		]);
	});

	test("without --repo it is a usage error", async () => {
		const run = await khazad(["security"]);

		expect(run.code).toBe(2);
		expect(run.stderr).toContain("--repo");
	});
});
