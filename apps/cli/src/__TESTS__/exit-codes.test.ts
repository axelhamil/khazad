import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { RULE_IDS } from "@packages/contract/rule-ids";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { at, containerUrl, FIXTURES, listAt, startContainers, stopContainers } from "@packages/test/helpers";

const TIMEOUT = 60_000;
const CONTAINERS_UP_TIMEOUT = 600_000;
const MAIN = join(import.meta.dir, "..", "main.ts");
const EVENTS_SEED = join(FIXTURES, "seed-events.sql");
const TENANT_QUERY = "SELECT id, created_at FROM events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20";
const DRIZZLE_APP = join(FIXTURES, "drizzle-app");
const SNIPPETS = join(FIXTURES, "snippets");
const UNREACHABLE = "postgres://postgres:khazad@127.0.0.1:1/khazad_test";
let url18 = "";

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

function seqScanArgs(...extra: string[]): string[] {
	return [
		"explain",
		"--url",
		url18,
		"--setup",
		EVENTS_SEED,
		"-e",
		TENANT_QUERY,
		"--params",
		"[46]",
		"--runs",
		"1",
	].concat(extra);
}

function rules(envelope: unknown): unknown[] {
	return listAt(envelope, "result", "custom", "findings").map((finding) => at(finding, "rule"));
}

beforeAll(() => {
	startContainers();
	url18 = containerUrl(18) ?? "";
}, CONTAINERS_UP_TIMEOUT);

afterAll(() => {
	stopContainers();
}, CONTAINER_STOP_TIMEOUT);

describe("exit codes", () => {
	test(
		"explain on a seq scan with --fail-on any exits 1 and prints a valid envelope",
		async () => {
			const run = await khazad(seqScanArgs("--fail-on", "any", "--json"));
			const envelope = parseEnvelope(JSON.parse(run.stdout));

			expect(run.code).toBe(1);
			expect(envelope.ok).toBe(true);
			expect(rules(envelope)).toContain("seq_scan_selective_filter");
		},
		TIMEOUT,
	);

	test(
		"--fail-on none exits 0 with the same findings",
		async () => {
			const none = await khazad(seqScanArgs("--fail-on", "none", "--json"));
			const otherRule = await khazad(seqScanArgs("--fail-on", "sort_spills_to_disk,stale_stats", "--json"));
			const sameRule = await khazad(seqScanArgs("--fail-on", "seq_scan_selective_filter"));

			expect(none.code).toBe(0);
			expect(rules(parseEnvelope(JSON.parse(none.stdout)))).toContain("seq_scan_selective_filter");
			expect(otherRule.code).toBe(0);
			expect(sameRule.code).toBe(1);
		},
		TIMEOUT,
	);

	test(
		"a statement the server refuses exits 4 with its own error, not the aborted transaction that follows",
		async () => {
			const run = await khazad(["investigate", "--url", url18, "-e", "SELECT 1/0"]);

			expect(run.code).toBe(4);
			expect(run.stderr).toContain("division by zero");
			expect(run.stderr).not.toContain("aborted");
		},
		TIMEOUT,
	);

	test("unknown command exits 2", async () => {
		const run = await khazad(["frobnicate"]);

		expect(run.code).toBe(2);
		expect(run.stderr).toContain('unknown command "frobnicate"');
	});

	test("bare khazad prints the help on stderr only and exits 2", async () => {
		const run = await khazad([]);

		expect(run.code).toBe(2);
		expect(run.stdout).toBe("");
		expect(run.stderr).toContain("Exit codes:");
	});

	test("a production-looking URL with --json prints a failure envelope coded unsafe_target and exits 3", async () => {
		const run = await khazad(["explain", "--url", "postgres://u:p@localhost:1/shop_prod", "-e", "SELECT 1", "--json"]);
		const envelope = parseEnvelope(JSON.parse(run.stdout));

		expect(run.code).toBe(3);
		expect(envelope).toMatchObject({ command: "explain", ok: false, result: null });
		expect(envelope.error?.code).toBe("unsafe_target");
		expect(run.stderr).toContain("refused");
	});

	test("a production-looking URL exits 3 and never opens a connection", async () => {
		const run = await khazad(["explain", "--url", "postgres://u:p@localhost:1/shop_prod", "-e", "SELECT 1"]);

		expect(run.code).toBe(3);
		expect(run.stderr).toContain("refused");
		expect(run.stderr).not.toContain("cannot connect");
	});

	test("an unreachable local port exits 4, also with --fail-on any", async () => {
		const plain = await khazad(["explain", "--url", UNREACHABLE, "-e", "SELECT 1"]);
		const failOn = await khazad(["explain", "--url", UNREACHABLE, "-e", "SELECT 1", "--fail-on", "any", "--json"]);
		const envelope = parseEnvelope(JSON.parse(failOn.stdout));

		expect(plain.code).toBe(4);
		expect(failOn.code).toBe(4);
		expect(envelope.error?.code).toBe("database");
	});

	test("--json on an error prints one envelope with ok false and nothing else on stdout", async () => {
		const run = await khazad(["explain", "--url", UNREACHABLE, "-e", "SELECT 1", "--json"]);
		const envelope = parseEnvelope(JSON.parse(run.stdout));

		expect(envelope).toMatchObject({ schemaVersion: 1, command: "explain", ok: false, result: null });
		expect(envelope.error?.message).toContain("cannot connect");
		expect(run.stderr).toContain("cannot connect");
		expect(run.stdout.trim().split("\n").at(-1)).toBe("}");
	});

	test("--fail-on with an unknown rule id exits 2 and lists the valid ids", async () => {
		const run = await khazad(["explain", "--url", UNREACHABLE, "-e", "SELECT 1", "--fail-on", "seq_scan,stale_stats"]);

		expect(run.code).toBe(2);
		expect(run.stderr).toContain('"seq_scan"');

		for (const rule of RULE_IDS) expect(run.stderr).toContain(rule);
	});

	test(
		"a drizzle snippet sending COMMIT exits 2 like the SQL guard, never 4",
		async () => {
			const run = await khazad([
				"drizzle",
				join(SNIPPETS, "run-commit.ts"),
				"--run",
				"--repo",
				DRIZZLE_APP,
				"--url",
				url18,
				"--json",
			]);

			expect(run.code).toBe(2);
			expect(parseEnvelope(JSON.parse(run.stdout)).error?.code).toBe("usage");
			expect(run.stderr).toContain("transaction control is owned by khazad");
		},
		TIMEOUT,
	);

	test(
		"a drizzle snippet that swallows a failed statement exits 4 with the server error, not a lexer settings usage error",
		async () => {
			const run = await khazad([
				"drizzle",
				join(SNIPPETS, "run-swallowed-error.ts"),
				"--run",
				"--repo",
				DRIZZLE_APP,
				"--url",
				url18,
			]);

			expect(run.code).toBe(4);
			expect(run.stderr).toContain("current transaction is aborted");
			expect(run.stderr).not.toContain("standard_conforming_strings");
		},
		TIMEOUT,
	);

	test("a malformed drizzle snippet exits 2", async () => {
		const noDefault = await khazad(["drizzle", join(SNIPPETS, "no-default.ts"), "--repo", DRIZZLE_APP, "--sql-only"]);
		const notBuilder = await khazad([
			"drizzle",
			join(SNIPPETS, "build-not-a-builder.ts"),
			"--repo",
			DRIZZLE_APP,
			"--sql-only",
		]);
		const badStates = await khazad(["drizzle-ddl", join(SNIPPETS, "ddl-bad-shape.ts"), "--repo", DRIZZLE_APP]);

		expect([noDefault.code, notBuilder.code, badStates.code]).toEqual([2, 2, 2]);
		expect(notBuilder.stderr).toContain("query builder");
		expect(badStates.stderr).toContain("must return { before");
	});

	test("a missing drizzle snippet, schema or ddl snippet file exits 2 with the path to check", async () => {
		const snippet = await khazad(["drizzle", "nope.ts", "--repo", DRIZZLE_APP, "--sql-only"]);
		const schema = await khazad([
			"drizzle",
			join(SNIPPETS, "build.ts"),
			"--repo",
			DRIZZLE_APP,
			"--schema",
			"nope-schema.ts",
			"--sql-only",
		]);
		const ddl = await khazad(["drizzle-ddl", "nope.ts", "--repo", DRIZZLE_APP]);

		expect([snippet.code, schema.code, ddl.code]).toEqual([2, 2, 2]);
		expect(snippet.stderr).toContain(`cannot read nope.ts: check the path (relative to ${FIXTURES})`);
		expect(schema.stderr).toContain("cannot read nope-schema.ts");
		expect(ddl.stderr).toContain("cannot read nope.ts");
	});

	test(
		"a setup failing on the server keeps its SQLSTATE in the message",
		async () => {
			const run = await khazad([
				"explain",
				"--url",
				url18,
				"--setup",
				join(FIXTURES, "setup-missing-table.sql"),
				"-e",
				"SELECT 1",
			]);

			expect(run.code).toBe(4);
			expect(run.stderr).toContain("(SQLSTATE 42P01)");
		},
		TIMEOUT,
	);

	test(
		"a setup turning standard_conforming_strings off exits 2, not 4",
		async () => {
			const run = await khazad([
				"explain",
				"--url",
				url18,
				"--setup",
				join(FIXTURES, "setup-lexer-change.sql"),
				"-e",
				"SELECT 1",
				"--json",
			]);

			expect(run.code).toBe(2);
			expect(parseEnvelope(JSON.parse(run.stdout)).error?.code).toBe("usage");
		},
		TIMEOUT,
	);

	test("--help documents the five exit codes", async () => {
		const run = await khazad(["--help"]);

		expect(run.code).toBe(0);
		expect(run.stdout).toContain("--fail-on");
		expect(run.stdout).toContain("an unknown command prints no envelope");

		for (const line of [/^ {2}0 /m, /^ {2}1 /m, /^ {2}2 /m, /^ {2}3 /m, /^ {2}4 /m]) expect(run.stdout).toMatch(line);
	});
});

describe("--sarif", () => {
	function sarifResults(stdout: string): unknown[] {
		return listAt(JSON.parse(stdout), "runs", 0, "results");
	}

	test("--sarif together with --json exits 2", async () => {
		const run = await khazad(["explain", "--url", UNREACHABLE, "-e", "SELECT 1", "--sarif", "--json"]);

		const envelope = parseEnvelope(JSON.parse(run.stdout));

		expect(run.code).toBe(2);
		expect(envelope).toMatchObject({ ok: false, result: null });
		expect(envelope.error?.code).toBe("usage");
		expect(run.stderr).toContain("--sarif");
	});

	test(
		"explain --file reports each finding at the file and the first line of the statement",
		async () => {
			const run = await khazad([
				"explain",
				"--url",
				url18,
				"--setup",
				EVENTS_SEED,
				"--file",
				"tenant-events.sql",
				"--params",
				"[46]",
				"--runs",
				"1",
				"--sarif",
				"--fail-on",
				"seq_scan_selective_filter",
			]);
			const seqScan = sarifResults(run.stdout).find((result) => at(result, "ruleId") === "seq_scan_selective_filter");

			expect(run.code).toBe(1);
			expect(at(JSON.parse(run.stdout), "version")).toBe("2.1.0");
			expect(at(seqScan, "locations", 0, "physicalLocation", "artifactLocation")).toEqual({
				uri: "fixtures/tenant-events.sql",
				uriBaseId: "%SRCROOT%",
			});
			expect(at(seqScan, "locations", 0, "physicalLocation", "region", "startLine")).toBe(3);
		},
		TIMEOUT,
	);

	test(
		"explain --file --json: every finding carries the file as given and the statement line, through parseEnvelope",
		async () => {
			const run = await khazad([
				"explain",
				"--url",
				url18,
				"--setup",
				EVENTS_SEED,
				"--file",
				"tenant-events.sql",
				"--params",
				"[46]",
				"--runs",
				"1",
				"--json",
			]);
			const findings = listAt(parseEnvelope(JSON.parse(run.stdout)).result, "custom", "findings");

			expect(findings.length).toBeGreaterThan(0);
			expect(findings.map((finding) => at(finding, "location"))).toEqual(
				findings.map(() => ({ file: "tenant-events.sql", line: 3 })),
			);
		},
		TIMEOUT,
	);

	test(
		"investigate --drizzle --run --sarif reports the N+1 at the repository line, relative to the git root",
		async () => {
			const run = await khazad([
				"investigate",
				"--drizzle",
				join(FIXTURES, "eval", "defects", "n-plus-one.ts"),
				"--repo",
				join(FIXTURES, "eval", "drizzle-app"),
				"--run",
				"--url",
				url18,
				"--setup",
				join(FIXTURES, "eval", "schema.sql"),
				"--runs",
				"1",
				"--sarif",
			]);
			const nPlusOne = sarifResults(run.stdout).find((result) => at(result, "ruleId") === "n_plus_one");

			expect(run.code).toBe(0);
			expect(at(nPlusOne, "locations", 0, "physicalLocation")).toEqual({
				artifactLocation: { uri: "fixtures/eval/drizzle-app/src/orders.repository.ts", uriBaseId: "%SRCROOT%" },
				region: { startLine: 12 },
			});
		},
		TIMEOUT,
	);

	test(
		"a bare -e query has findings but no file: zero results, no made up location",
		async () => {
			const sarif = await khazad(seqScanArgs("--sarif"));
			const json = await khazad(seqScanArgs("--json"));

			expect(sarif.code).toBe(0);
			expect(sarifResults(sarif.stdout)).toEqual([]);
			expect(rules(parseEnvelope(JSON.parse(json.stdout)))).toContain("seq_scan_selective_filter");
		},
		TIMEOUT,
	);
});
