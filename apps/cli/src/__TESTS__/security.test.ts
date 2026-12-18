import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { at, commitSql, FIXTURES, listAt } from "@packages/test/helpers";
import { startPgContainer } from "@packages/test/pg-server";

const MAIN = join(import.meta.dir, "..", "main.ts");
const EVAL_APP = join(FIXTURES, "eval", "drizzle-app");
const VULNERABLE_APP = join(FIXTURES, "eval", "vulnerable-drizzle-app");
const SECURITY_DIR = join(EVAL_APP, "src", "security");
const RAW_DYNAMIC = join(SECURITY_DIR, "raw-dynamic.ts");
const APP_MIGRATIONS = join(EVAL_APP, "drizzle");
const PLANTED_MIGRATION = "eval/drizzle-app/drizzle/0002_security_defects.sql";
const TIMEOUT = 60_000;
const CONTAINER_TIMEOUT = 300_000;

const PLANTED = [
	"sql_raw_dynamic at eval/drizzle-app/src/security/raw-dynamic.ts:9",
	"sql_identifier_dynamic at eval/drizzle-app/src/security/identifier-dynamic.ts:8",
	"execute_dynamic_string at eval/drizzle-app/src/security/execute-dynamic.ts:7",
	"sql_string_concatenation at eval/drizzle-app/src/security/concatenated-query.ts:8",
	"tenant_predicate_missing at eval/drizzle-app/src/security/tenant-missing.ts:9",
	"tenant_predicate_missing at eval/drizzle-app/src/security/tenant-or.ts:9",
	"where_may_be_undefined at eval/drizzle-app/src/security/lost-filter.ts:14",
	"write_without_where at eval/drizzle-app/src/security/write-without-where.ts:8",
	"mass_assignment at eval/drizzle-app/src/security/mass-assignment.ts:12",
	"like_unescaped_input at eval/drizzle-app/src/security/like-unescaped.ts:12",
	"limit_from_input at eval/drizzle-app/src/security/limit-from-input.ts:12",
	`rls_disabled at ${PLANTED_MIGRATION}:1`,
	`policy_dropped at ${PLANTED_MIGRATION}:2`,
	`public_table_grant at ${PLANTED_MIGRATION}:3`,
	`schema_create_to_public at ${PLANTED_MIGRATION}:4`,
	`public_default_privileges at ${PLANTED_MIGRATION}:5`,
	`security_definer_search_path at ${PLANTED_MIGRATION}:6`,
	`external_access_extension at ${PLANTED_MIGRATION}:10`,
	`app_role_bypass_rls at ${PLANTED_MIGRATION}:11`,
	`app_role_superuser at ${PLANTED_MIGRATION}:12`,
	"app_role_superuser on postgres",
	"app_role_bypass_rls on postgres",
	"app_role_create_privileges on postgres",
	"app_role_owns_rls_table on sec.tenant_notes",
	"function_in_writable_schema on sec",
	"schema_create_to_public on sec_open",
	"public_table_grant on sec.price_list",
	"public_default_privileges on default privileges of postgres on tables in schema sec_open",
	"security_definer_search_path on sec.definer_open()",
	"external_access_extension on extension dblink",
	"sensitive_column_plain_text on sec.accounts.password",
	"tenant_table_without_rls on sec.tenant_projects",
	"rls_policy_tenant_drift on sec.tenant_invoices",
	"rls_policy_tenant_drift on sec.tenant_receipts",
	"rls_policy_tenant_drift on sec.tenant_files",
	"rls_enabled_without_policy on sec.tenant_notes",
];

const CONTROLS = [
	"app_role_owns_rls_table on sec.tenant_secrets",
	"schema_create_to_public on sec",
	"schema_create_to_public on public",
	"public_table_grant on sec.audit_log",
	"public_default_privileges on default privileges of postgres on tables in schema sec",
	"security_definer_search_path on sec.definer_pinned()",
	"security_definer_search_path on sec.definer_revoked()",
	"external_access_extension on extension pgcrypto",
	"sensitive_column_plain_text on sec.accounts.password_hash",
	"sensitive_column_plain_text on sec.accounts.reset_token",
	"tenant_table_without_rls on sec.tenant_tasks",
	"rls_policy_tenant_drift on sec.tenant_tasks",
	"rls_policy_tenant_drift on sec.tenant_comments",
	"rls_policy_tenant_drift on sec.tenant_orders",
	"rls_enabled_without_policy on sec.tenant_tasks",
];

interface Run {
	code: number;
	stdout: string;
	stderr: string;
}

let server: ReturnType<typeof startPgContainer> | undefined;
let planted = "";
let clean = "";

beforeAll(async () => {
	server = startPgContainer("khazad-test-security", 18);
	planted = server.url.replace(/\/khazad$/, "/planted");
	clean = server.url.replace(/\/khazad$/, "/clean");
	await commitSql(server.url, "CREATE DATABASE planted");
	await commitSql(server.url, "CREATE DATABASE clean");
	await commitSql(planted, await Bun.file(join(FIXTURES, "eval", "security.sql")).text());
}, CONTAINER_TIMEOUT);

afterAll(() => {
	server?.stop();
}, CONTAINER_STOP_TIMEOUT);

async function khazad(args: string[]): Promise<Run> {
	const child = Bun.spawn(["bun", MAIN, ...args], {
		cwd: FIXTURES,
		env: { ...process.env, DATABASE_URL: "" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);

	return { code, stdout, stderr };
}

function findingKeys(run: Run): string[] {
	return listAt(parseEnvelope(JSON.parse(run.stdout)), "result", "findings").map((finding) => {
		const file = at(finding, "location", "file");

		if (typeof file === "string") return `${at(finding, "rule")} at ${file}:${at(finding, "location", "line")}`;

		return `${at(finding, "rule")} on ${at(finding, "node")}`;
	});
}

function plantedRun(): string[] {
	return ["--repo", EVAL_APP, "--url", planted, "--app-role", "postgres", "--tenant-column", "tenant_id"];
}

function controlsOnly(): string[] {
	const migrations = mkdtempSync(join(tmpdir(), "khazad-security-controls-"));

	for (const file of ["0000_base.sql", "0001_security_controls.sql"])
		copyFileSync(join(APP_MIGRATIONS, file), join(migrations, file));

	const safeFiles = readdirSync(SECURITY_DIR).filter((file) => file.includes("safe"));

	return [
		"--repo",
		EVAL_APP,
		...safeFiles.flatMap((file) => ["--path", join(SECURITY_DIR, file)]),
		"--migrations",
		migrations,
		"--url",
		clean,
		"--app-role",
		"khazad_eval_app",
		"--tenant-column",
		"tenant_id",
	];
}

describe("security", () => {
	test(
		"on the eval app it reports every planted code, migration and catalog defect, and none of their controls",
		async () => {
			const run = await khazad(["security", ...plantedRun(), "--json"]);
			const keys = findingKeys(run);

			expect(run.code).toBe(0);
			expect(keys).toEqual(expect.arrayContaining(PLANTED));
			expect(keys.filter((key) => CONTROLS.includes(key))).toEqual([]);
			expect(keys.filter((key) => /safe\.ts|0000_base|0001_security_controls/.test(key))).toEqual([]);
			expect(keys.filter((key) => key.startsWith("drizzle_orm_vulnerable_version"))).toEqual([]);
		},
		TIMEOUT,
	);

	test(
		"--fail-on high exits 1 on the planted set and 0 on the controls only",
		async () => {
			const onPlanted = await khazad(["security", ...plantedRun(), "--fail-on", "high"]);
			const onControls = await khazad(["security", ...controlsOnly(), "--fail-on", "high", "--json"]);

			expect(onPlanted.code).toBe(1);
			expect(onControls.code).toBe(0);
			expect(findingKeys(onControls)).toEqual([]);
		},
		TIMEOUT,
	);

	test("--offline lists the catalog rules as not checked instead of reading a database", async () => {
		const run = await khazad(["security", "--repo", EVAL_APP, "--offline", "--json"]);
		const notChecked = listAt(parseEnvelope(JSON.parse(run.stdout)), "result", "notChecked");

		expect(run.code).toBe(0);
		expect(notChecked.map((entry) => at(entry, "reason"))).toEqual(
			expect.arrayContaining([expect.stringContaining("--offline")]),
		);
	});

	test("--sarif reports sql.raw of a parameter at its line, relative to the git root, ranked as security", async () => {
		const run = await khazad(["security", "--repo", EVAL_APP, "--path", RAW_DYNAMIC, "--offline", "--sarif"]);
		const log = JSON.parse(run.stdout);
		const results = listAt(log, "runs", 0, "results").filter((result) =>
			String(at(result, "locations", 0, "physicalLocation", "artifactLocation", "uri")).endsWith(".ts"),
		);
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
		const run = await khazad(["security", "--repo", VULNERABLE_APP, "--offline", "--json", "--fail-on", "any"]);
		const envelope = parseEnvelope(JSON.parse(run.stdout));

		expect(run.code).toBe(1);
		expect(envelope.ok).toBe(true);
		expect(listAt(envelope, "result", "findings").map((finding) => at(finding, "location"))).toEqual([
			{ file: "eval/vulnerable-drizzle-app/package.json", line: 6 },
		]);
	});

	test("without a database URL nor --offline it is a usage error that names --offline", async () => {
		const run = await khazad(["security", "--repo", VULNERABLE_APP]);

		expect(run.code).toBe(2);
		expect(run.stderr).toContain("--offline");
	});
});
