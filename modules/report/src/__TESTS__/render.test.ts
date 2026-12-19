import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { outputSchemas } from "@packages/contract/outputs";
import { PR_COMMENT_MAX_BYTES } from "../domain/pr-comment.ts";
import { renderRun } from "../services/render-run.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "..", "..", "packages", "contract", "fixtures");
const GOLDEN = join(import.meta.dir, "golden");

function fixture(name: string) {
	return parseEnvelope(JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")));
}

function expectGolden(name: string, actual: string): void {
	const path = join(GOLDEN, name);

	if (process.env.UPDATE_GOLDEN === "1" || !existsSync(path)) writeFileSync(path, actual);

	expect(actual).toBe(readFileSync(path, "utf8"));
}

function investigateWith(count: number) {
	const envelope = fixture("investigate-run");
	const result = JSON.parse(JSON.stringify(envelope.result));
	const base = result.statements[0].findings[0];

	result.statements[0].findings = Array.from({ length: count }, (_, index) => ({
		...base,
		hint: `${base.hint} (copy ${index})`,
	}));

	return parseEnvelope({ ...envelope, result });
}

describe("report templates", () => {
	for (const name of ["investigate-run", "compare-run", "advise-index-run", "verify-run", "security-run"]) {
		test(`${name}: full report matches its golden file`, () => {
			expectGolden(`${name}.report.md`, renderRun(fixture(name), "report").markdown);
		});

		test(`${name}: PR comment matches its golden file`, () => {
			expectGolden(`${name}.pr-comment.md`, renderRun(fixture(name), "pr-comment").markdown);
		});
	}

	test("a 1000 finding run stays under the PR comment cap and says what it left out", () => {
		const output = renderRun(investigateWith(1000), "pr-comment");

		expect(new TextEncoder().encode(output.markdown).length).toBeLessThanOrEqual(PR_COMMENT_MAX_BYTES);
		expect(output.omitted).toBeGreaterThan(0);
		expect(output.markdown).toContain(`${output.omitted} more findings not shown`);
		expect(output.findings).toBe(1002);
	});

	test("the plan lines left out are all counted, the ones khazad explain already hid included", () => {
		const envelope = fixture("compare-run");
		const result = outputSchemas.compare.parse(envelope.result);
		const textPlan = Array.from({ length: 100 }, (_, index) => `plan line ${index + 1}`).join("\n");
		const long = { ...result, after: { ...result.after, textPlan, hiddenPlanLines: 40 } };
		const { markdown } = renderRun(parseEnvelope({ ...envelope, result: long }), "report");

		expect(markdown).toContain("plan line 24\n... 116 more plan lines");
	});

	test("a proposal without a verifier verdict is marked unverified", () => {
		const envelope = fixture("verify-run");
		const { verified: _, ...result } = outputSchemas.verify.parse(envelope.result);
		const unverified = parseEnvelope({ ...envelope, result });

		for (const format of ["report", "pr-comment"] as const)
			expect(renderRun(unverified, format).markdown).toContain("Verified: **unverified**");
	});

	test("the PR comment cap drops performance findings before a security finding", () => {
		const envelope = investigateWith(1000);
		const result = JSON.parse(JSON.stringify(envelope.result));
		const base = result.statements[0].findings[0];

		result.statements[0].findings.push({ ...base, rule: "sql_raw_dynamic", hint: "planted security finding" });

		const output = renderRun(parseEnvelope({ ...envelope, result }), "pr-comment");

		expect(output.omitted).toBeGreaterThan(0);
		expect(output.markdown).toContain("<details open>\n<summary>Security (1)</summary>");
		expect(output.markdown).toContain("planted security finding");
	});

	test("a command without a report template is a usage error", () => {
		const envelope = parseEnvelope({
			...fixture("compare-run"),
			command: "agents",
			result: {
				harness: "claude",
				dir: "/x",
				mode: "copy",
				written: [],
				skipped: [],
				commands: { dir: "/x", written: [], skipped: [] },
			},
		});

		expect(() => renderRun(envelope, "report")).toThrow("no report template for agents");
	});
});
