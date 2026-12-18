import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommandResult, outputSchemas } from "@packages/contract/outputs";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { commitSql, FIXTURES } from "@packages/test/helpers";
import { type HypopgServer, startHypopgContainer } from "@packages/test/hypopg-server";
import { SQL } from "bun";
import { verifyCommand } from "./commands.ts";
import { runJson } from "./run-json.ts";

const TIMEOUT = 120_000;
const CONTAINER_TIMEOUT = 300_000;
const TENANT_QUERY = "SELECT id, created_at FROM events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20";
const VISITS = `
	CREATE TABLE visits (id int PRIMARY KEY, shop_id int NOT NULL, region text NOT NULL, created_at timestamptz NOT NULL);
	INSERT INTO visits
	SELECT g,
	       CASE WHEN g % 10 < 3 THEN 1 WHEN g % 10 < 8 THEN 2 + g / 10 % 19 ELSE 1000 + g END,
	       CASE WHEN g % 10 < 3 THEN 'us' ELSE 'eu' END,
	       '2025-01-01'::timestamptz + g * interval '1 minute'
	FROM generate_series(1, 20000) g;
	ANALYZE visits;`;
const TENANT_INDEX = "CREATE INDEX ON events (tenant_id, created_at DESC)";

let server: HypopgServer | undefined;
let url = "";
let scratch = "";

beforeAll(async () => {
	server = startHypopgContainer("khazad-test-verify-pg18");
	url = new URL(server.url).href.replace(/\/khazad$/, "/verify");
	scratch = mkdtempSync(join(tmpdir(), "khazad-verify-"));
	await commitSql(server.url, "CREATE DATABASE verify");
	await commitSql(url, await Bun.file(join(FIXTURES, "seed-events.sql")).text());
	await commitSql(url, await Bun.file(join(FIXTURES, "seed-teams.sql")).text());
	await commitSql(url, VISITS);
}, CONTAINER_TIMEOUT);

afterAll(() => {
	server?.stop();
}, CONTAINER_STOP_TIMEOUT);

async function verify(args: string[]): Promise<CommandResult<"verify">> {
	return outputSchemas.verify.parse(await runJson(verifyCommand, ["--url", url, "--runs", "3", ...args]));
}

function stableChecks(result: CommandResult<"verify">) {
	return result.checks.map(({ check, scenario, index, status, reason }) => ({
		check,
		scenario,
		index,
		status,
		reason,
	}));
}

function rowsPerScenario(result: CommandResult<"verify">): number[] {
	return result.checks.flatMap(({ check, numbers }) => (check === "same_rows" ? [numbers.rows_before ?? 0] : []));
}

async function databaseState(): Promise<unknown> {
	const client = new SQL({ url, max: 1 });

	try {
		return await client.unsafe(
			`SELECT (SELECT count(*) FROM events)::int AS rows,
			        (SELECT md5(string_agg(e::text, ',' ORDER BY id)) FROM events e) AS data,
			        (SELECT string_agg(indexdef, ';' ORDER BY indexdef) FROM pg_indexes WHERE schemaname = 'public') AS indexes`,
		);
	} finally {
		await client.close();
	}
}

describe("verify on PostgreSQL 18", () => {
	test(
		"the same verify run twice returns the same scenarios and check results, with the largest tenant",
		async () => {
			const args = ["-e", TENANT_QUERY, "--index", TENANT_INDEX, "--tenant-column", "tenant_id"];
			const first = await verify(args);
			const second = await verify(args);
			const largest = first.scenarios.find((scenario) => scenario.name === "largest_tenant");

			expect(first.scenarios.map((scenario) => scenario.name)).toEqual(["hot", "cold", "rare", "largest_tenant"]);
			expect(largest?.params).toEqual(["1"]);
			expect(second.scenarios).toEqual(first.scenarios);
			expect(stableChecks(second)).toEqual(stableChecks(first));
			expect(first.verdict.decision).toBe("keep");
		},
		TIMEOUT,
	);

	test(
		"a statement normalized by pg_stat_statements is verified on its hot and cold scenarios",
		async () => {
			const file = join(FIXTURES, "normalized-team-for-user.sql");
			const index = "CREATE INDEX ON team_members (user_id)";
			const result = await verify(["--file", file, "--index", index]);

			expect(result.scenarios.map((scenario) => scenario.name)).toEqual(["hot", "cold"]);
			expect(result.scenarios[1]?.params.slice(4)).toEqual(["[]", "true", "true", "true"]);
			expect(result.verdict.decision).toBe("keep");
		},
		TIMEOUT,
	);

	test(
		"a skewed column adds the rare scenario, and each scenario measures a combination that exists",
		async () => {
			const query = "SELECT id FROM visits WHERE shop_id = $1 AND region = $2 ORDER BY id";
			const result = await verify(["-e", query, "--index", "CREATE INDEX ON visits (shop_id, region)"]);
			const [hot, cold, rare] = result.scenarios;

			expect(result.scenarios.map(({ name }) => name)).toEqual(["hot", "cold", "rare"]);
			expect([hot?.params, cold?.params[1], rare?.params[1]]).toEqual([["1", "us"], "eu", "eu"]);
			expect(rowsPerScenario(result).map((rows) => rows > 0)).toEqual([true, true, true]);
			expect(rowsPerScenario(result)[2]).toBe(1);
		},
		TIMEOUT,
	);

	test(
		"a range with two bounds on one column is measured on rows, not on an empty range",
		async () => {
			const query = "SELECT id FROM visits WHERE created_at >= $1 AND created_at < $2 ORDER BY id";
			const result = await verify(["-e", query, "--index", "CREATE INDEX ON visits (created_at)"]);

			expect(rowsPerScenario(result).map((rows) => rows > 0)).toEqual([true, true]);
			expect(result.verdict.decision).toBe("keep");
		},
		TIMEOUT,
	);

	test(
		"an index on a written table reports its write cost in JSON, and nothing persists",
		async () => {
			const before = await databaseState();
			const result = await verify(["-e", TENANT_QUERY, "--params", "[7]", "--index", TENANT_INDEX]);
			const writeCost = result.checks.find((check) => check.check === "write_cost");

			expect(writeCost?.index).toBe(TENANT_INDEX);
			expect(writeCost?.status).toBe("pass");
			expect(writeCost?.numbers.insert_extra_wal_bytes ?? 0).toBeGreaterThan(0);
			expect(writeCost?.numbers.sample_rows).toBe(100);
			expect(await databaseState()).toEqual(before);
		},
		TIMEOUT,
	);

	test(
		"tenantColumns of the config gives the largest_tenant scenario without --tenant-column",
		async () => {
			const config = join(scratch, "tenant.config.ts");

			writeFileSync(config, 'export default { schemaVersion: 1, tenantColumns: ["events.tenant_id"] };\n');

			const result = await verify(["-e", TENANT_QUERY, "--index", TENANT_INDEX, "--config", config]);

			expect(result.scenarios.map((scenario) => scenario.name)).toContain("largest_tenant");
		},
		TIMEOUT,
	);

	test(
		"a rewrite that returns other rows fails same_rows and is rejected",
		async () => {
			const rewrite = join(scratch, "other-rows.sql");

			writeFileSync(rewrite, "SELECT id, created_at FROM events WHERE tenant_id = $1 ORDER BY created_at LIMIT 20");

			const result = await verify(["-e", TENANT_QUERY, "--params", "[7]", "--after-file", rewrite]);

			expect(result.checks.find((check) => check.check === "same_rows")?.status).toBe("fail");
			expect(result.verdict.decision).toBe("reject");
		},
		TIMEOUT,
	);
});
