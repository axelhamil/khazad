import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { parseEnvelope } from "@packages/contract/envelope";
import {
	at,
	commitSql,
	containerUrl,
	databaseContent,
	FIXTURES,
	listAt,
	startContainers,
	stopContainers,
} from "@packages/test/helpers";

const TIMEOUT = 120_000;
const CLI = join(import.meta.dir, "..", "..", "..", "cli", "src", "main.ts");
const QUERY = "SELECT id FROM events WHERE tenant_id = 7 ORDER BY created_at DESC LIMIT 5";
const INDEX = "CREATE INDEX ON events (tenant_id, created_at DESC)";
const WRITE = "DELETE FROM events WHERE tenant_id = 7";
const WRITE_INDEX = "CREATE INDEX ON events (tenant_id)";
let url = "";

async function connect(databaseUrl: string, ...options: string[]): Promise<Client> {
	const client = new Client({ name: "khazad-test", version: "0.0.0" });

	await client.connect(
		new StdioClientTransport({
			command: process.execPath,
			args: [CLI, "mcp", ...options],
			cwd: FIXTURES,
			env: { PATH: process.env.PATH ?? "", DATABASE_URL: databaseUrl },
		}),
	);

	return client;
}

async function call(client: Client, name: string, args: Record<string, unknown>) {
	const result = await client.callTool({ name, arguments: args });
	const [block] = Array.isArray(result.content) ? result.content : [];
	const text = at(block, "text");

	if (typeof text !== "string") throw new Error(`tool ${name} returned no text`);

	return { isError: result.isError === true, envelope: parseEnvelope(JSON.parse(text)) };
}

beforeAll(async () => {
	startContainers();
	url = containerUrl(18) ?? "";
	await commitSql(url, await Bun.file(join(FIXTURES, "seed-events.sql")).text());
}, 600_000);

afterAll(() => {
	stopContainers();
}, 60_000);

describe("khazad mcp over stdio", () => {
	test(
		"each tool returns the envelope of its command, valid against the contract",
		async () => {
			const client = await connect(url);
			const inputs: Record<string, Record<string, unknown>> = {
				probe: {},
				statements: { limit: 3 },
				investigate: { sql: QUERY, runs: 2 },
				explain: { sql: QUERY, runs: 2 },
				"advise-index": { sql: QUERY, top: 1 },
				compare: { sql: QUERY, indexes: [INDEX], runs: 2 },
				verify: { sql: QUERY, indexes: [INDEX], runs: 2 },
				audit: {},
				security: { repo: "eval/drizzle-app" },
				"migrations-lint": { dir: "eval/migrations/index-not-concurrent" },
				rules: { ruleId: "deep_offset" },
			};
			const { tools } = await client.listTools();

			expect(tools.map(({ name }) => name).sort()).toEqual(Object.keys(inputs).sort());

			for (const [name, input] of Object.entries(inputs)) {
				const run = await call(client, name, input);

				expect({ name, isError: run.isError, command: run.envelope.command }).toEqual({
					name,
					isError: false,
					command: name === "migrations-lint" ? "migrations" : name,
				});
			}

			await client.close();
		},
		TIMEOUT,
	);

	test(
		"the candidates a client gives are the ones measured, and no temporary path leaks",
		async () => {
			const client = await connect(url);
			const rewrite = `${QUERY} OFFSET 0`;
			const run = await call(client, "compare", { sql: QUERY, candidateSql: rewrite, indexes: [INDEX] });

			await client.close();

			expect(at(run.envelope.result, "candidateQuery")).toBe(rewrite);
			expect(JSON.stringify(at(run.envelope.result, "after"))).toContain(INDEX);
			expect(JSON.stringify(run.envelope)).not.toContain("khazad-mcp-run-");
		},
		TIMEOUT,
	);

	test(
		"a database that is not local is refused with the typed error, whoever names it",
		async () => {
			const remote = "postgres://u:p@db.example.rds.amazonaws.com:5432/app";
			const byEnv = await connect(remote);
			const byOption = await connect(url, `--url=${remote}`);
			const runs = [await call(byEnv, "audit", {}), await call(byOption, "audit", {})];

			await Promise.all([byEnv.close(), byOption.close()]);

			expect(runs.map(({ envelope }) => envelope.error?.code)).toEqual(["unsafe_target", "unsafe_target"]);
		},
		TIMEOUT,
	);

	test(
		"a write runs only with --allow-writes, and the database is unchanged either way",
		async () => {
			const before = await databaseContent(url);
			const readOnly = await connect(url);
			const writable = await connect(url, "--allow-writes");
			const fix = { sql: WRITE, indexes: [WRITE_INDEX], runs: 2 };
			const refused = [await call(readOnly, "explain", { sql: WRITE }), await call(readOnly, "verify", fix)];
			const measured = await call(writable, "explain", { sql: WRITE, runs: 2 });
			const verified = await call(writable, "verify", fix);
			const wrong = await call(writable, "verify", { sql: WRITE, candidateSql: WRITE.replace("7", "8"), runs: 2 });

			await Promise.all([readOnly.close(), writable.close()]);

			expect(refused.map(({ isError }) => isError)).toEqual([true, true]);
			expect(refused.every(({ envelope }) => envelope.error?.message.includes("read only"))).toBe(true);
			expect(Number(at(measured.envelope.result, "custom", "changes", 0, "deleted"))).toBeGreaterThan(0);
			expect(at(verified.envelope.result, "verdict", "decision")).toBe("keep");
			expect(listAt(verified.envelope.result, "checks").map((check) => at(check, "check"))).toContain("same_rows");
			expect(at(wrong.envelope.result, "verdict", "decision")).toBe("reject");
			expect(at(wrong.envelope.result, "verdict", "reason")).toContain("same_rows");
			expect(await databaseContent(url)).toEqual(before);
		},
		TIMEOUT,
	);

	test(
		"a rewrite that writes through a function is refused by a read only server, index built or not",
		async () => {
			await commitSql(
				url,
				"CREATE SEQUENCE mcp_leaks; CREATE FUNCTION mcp_write() RETURNS bigint LANGUAGE sql VOLATILE AS $$ SELECT nextval('mcp_leaks') $$;",
			);

			const before = await databaseContent(url);
			const client = await connect(url);
			const rewrite = { sql: QUERY, candidateSql: "SELECT mcp_write()", runs: 2 };
			const runs = [
				await call(client, "compare", rewrite),
				await call(client, "compare", { ...rewrite, indexes: [INDEX] }),
				await call(client, "verify", { ...rewrite, indexes: [INDEX] }),
			];

			await client.close();

			for (const { isError, envelope } of runs) {
				expect(isError).toBe(true);
				expect(envelope.error?.message).toContain("read-only transaction");
			}

			expect(await databaseContent(url)).toEqual(before);
		},
		TIMEOUT,
	);

	test(
		"a managed server behind a local URL is refused by every tool that connects, writes allowed or not",
		async () => {
			const managed = new URL(url);

			managed.pathname = "/managed";
			await commitSql(url, "CREATE DATABASE managed");
			await commitSql(managed.href, "ALTER DATABASE managed SET neon.project_id = 'quiet-river-123'");

			const client = await connect(managed.href, "--allow-writes");
			const runs = [
				await call(client, "probe", {}),
				await call(client, "explain", { sql: "SELECT 1" }),
				await call(client, "verify", { sql: WRITE, indexes: [WRITE_INDEX] }),
			];

			await client.close();

			expect(runs.map(({ envelope }) => envelope.error?.code)).toEqual(Array(3).fill("unsafe_target"));
			expect(runs.every(({ envelope }) => envelope.error?.message.includes("Neon"))).toBe(true);
		},
		TIMEOUT,
	);
});
