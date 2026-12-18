import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { parseEnvelope } from "@packages/contract/envelope";
import { at, commitSql, containerUrl, FIXTURES, startContainers, stopContainers } from "@packages/test/helpers";
import { SQL } from "bun";

const TIMEOUT = 120_000;
const MAIN = join(import.meta.dir, "..", "main.ts");
const QUERY = "SELECT id FROM events WHERE tenant_id = 7 ORDER BY created_at DESC LIMIT 5";
let url = "";

async function connect(databaseUrl: string): Promise<Client> {
	const client = new Client({ name: "khazad-test", version: "0.0.0" });

	await client.connect(
		new StdioClientTransport({
			command: process.execPath,
			args: [MAIN],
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

function inputNames(tool: { inputSchema: unknown }): string[] {
	const properties = at(tool.inputSchema, "properties");

	return typeof properties === "object" && properties !== null ? Object.keys(properties) : [];
}

async function countEvents(): Promise<number> {
	const client = new SQL({ url, max: 1 });

	try {
		const rows = await client`SELECT count(*)::int AS n FROM events`;

		return Number(at(rows, 0, "n"));
	} finally {
		await client.close();
	}
}

beforeAll(async () => {
	startContainers();
	url = containerUrl(18) ?? "";
	await commitSql(url, await Bun.file(join(FIXTURES, "seed-events.sql")).text());
}, 600_000);

afterAll(() => {
	stopContainers();
}, 60_000);

describe("khazad MCP server over stdio", () => {
	test("tools/list returns exactly the five read-only tools", async () => {
		const client = await connect(url);
		const { tools } = await client.listTools();

		await client.close();

		expect(tools.map((tool) => tool.name).sort()).toEqual(["advise-index", "audit", "investigate", "probe", "rules"]);
		expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
		expect(tools.flatMap(inputNames).filter((name) => /url|write|setup|analyze|file|out/i.test(name))).toEqual([]);
	});

	test(
		"each tool returns an envelope that validates against the contract",
		async () => {
			const client = await connect(url);
			const runs = {
				probe: await call(client, "probe", {}),
				audit: await call(client, "audit", {}),
				investigate: await call(client, "investigate", { sql: QUERY, runs: 2 }),
				"advise-index": await call(client, "advise-index", { sql: QUERY, top: 1 }),
				rules: await call(client, "rules", { ruleId: "deep_offset" }),
			};

			await client.close();

			for (const [name, run] of Object.entries(runs)) {
				expect(run.isError).toBe(false);
				expect(run.envelope.command).toBe(name);
				expect(run.envelope.ok).toBe(true);
			}
			expect(runs.rules.envelope.connection).toBeUndefined();
		},
		TIMEOUT,
	);

	test(
		"a non-local database is refused with the typed error, nothing runs",
		async () => {
			const client = await connect("postgres://u:p@db.example.rds.amazonaws.com:5432/app");
			const run = await call(client, "audit", {});

			await client.close();

			expect(run.isError).toBe(true);
			expect(run.envelope.ok).toBe(false);
			expect(run.envelope.error?.code).toBe("unsafe_target");
		},
		TIMEOUT,
	);

	test(
		"an argument naming a database is dropped: the CLI still resolves its own",
		async () => {
			const client = await connect(url);
			const run = await call(client, "audit", { url: "postgres://u:p@db.example.rds.amazonaws.com:5432/app" });

			await client.close();

			expect(run.envelope.ok).toBe(true);
			expect(run.envelope.connection?.source).toBe("env DATABASE_URL");
		},
		TIMEOUT,
	);

	test(
		"a write statement is refused and the database is unchanged",
		async () => {
			const before = await countEvents();
			const client = await connect(url);
			const run = await call(client, "investigate", { sql: "DELETE FROM events" });

			await client.close();

			expect(run.isError).toBe(true);
			expect(run.envelope.ok).toBe(false);
			expect(await countEvents()).toBe(before);
		},
		TIMEOUT,
	);
});
