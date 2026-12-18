import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { outputSchemas } from "@packages/contract/outputs";
import { PR_COMMENT_MARKER, PR_COMMENT_MAX_BYTES } from "../domain/pr-comment.ts";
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

	test("two renders of the same input are byte identical", () => {
		for (const format of ["report", "pr-comment"] as const)
			expect(renderRun(fixture("investigate-run"), format)).toEqual(renderRun(fixture("investigate-run"), format));
	});

	test("findings are ordered by severity, errors first", () => {
		const { markdown } = renderRun(fixture("investigate-run"), "report");

		expect(markdown.indexOf("seq_scan_selective_filter")).toBeLessThan(markdown.indexOf("estimate_off"));
		expect(markdown.indexOf("n_plus_one")).toBeLessThan(markdown.indexOf("small_data"));
	});

	test("the PR comment starts with the marker and holds no plan excerpt", () => {
		const { markdown } = renderRun(fixture("investigate-run"), "pr-comment");

		expect(markdown.startsWith(`${PR_COMMENT_MARKER}\n`)).toBe(true);
		expect(markdown).not.toContain("Rows Removed by Filter");
	});

	test("a 1000 finding run stays under the PR comment cap and says what it left out", () => {
		const output = renderRun(investigateWith(1000), "pr-comment");

		expect(new TextEncoder().encode(output.markdown).length).toBeLessThanOrEqual(PR_COMMENT_MAX_BYTES);
		expect(output.omitted).toBeGreaterThan(0);
		expect(output.markdown).toContain(`${output.omitted} more findings not shown`);
		expect(output.findings).toBe(1002);
	});

	test("a small run is not truncated", () => {
		const output = renderRun(fixture("investigate-run"), "pr-comment");

		expect(output.omitted).toBe(0);
		expect(output.markdown).not.toContain("not shown");
	});

	test("a verify run shows the sql-verifier's verdict next to the proposed one", () => {
		const { markdown } = renderRun(fixture("verify-run"), "report");

		expect(markdown).toContain("Proposed: **reject**");
		expect(markdown).toContain("Verified: **rejected**");
		expect(markdown).toContain('Counterexample: cold, no_regression, params ["pending"]');
	});

	test("the PR comment names the counterexample without its parameters", () => {
		const { markdown } = renderRun(fixture("verify-run"), "pr-comment");

		expect(markdown).toContain("Counterexample: cold, no_regression (parameters and evidence in the full report)");
		expect(markdown).not.toContain("pending");
	});

	test("a proposal without a verifier verdict is marked unverified", () => {
		const envelope = fixture("verify-run");
		const { verified: _, ...result } = outputSchemas.verify.parse(envelope.result);
		const unverified = parseEnvelope({ ...envelope, result });

		for (const format of ["report", "pr-comment"] as const)
			expect(renderRun(unverified, format).markdown).toContain("Verified: **unverified**");
	});

	test("security findings come first, ranked by security-severity band, with what was not checked", () => {
		const { markdown } = renderRun(fixture("security-run"), "report");

		expect(markdown.indexOf("## Security")).toBeLessThan(markdown.indexOf("## Skipped"));
		expect(markdown.indexOf("**critical** `app_role_superuser`")).toBeLessThan(
			markdown.indexOf("**high** `rls_disabled`"),
		);
		expect(markdown.indexOf("**high** `rls_disabled`")).toBeLessThan(
			markdown.indexOf("**low** `sensitive_column_plain_text`"),
		);
		expect(markdown).toContain("not checked: drizzle_orm_vulnerable_version");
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
