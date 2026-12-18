import { deepStrictEqual, match, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { TOOLS } from "../../apps/mcp/src/tools.ts";

const REMOTE_DATABASE = "postgres://user@db.example.com:5432/app";

/**
 * Drives the `khazad mcp` installed in `dir` the way an MCP client does, with no database: handshake at the version
 * of the package, tool list, one real tool call, then a write and a remote database, both refused. Throws on the
 * first difference. Run by `scripts/install-smoke.sh` on the packed tarball.
 */
async function smoke(dir: string): Promise<void> {
	const { version } = JSON.parse(readFileSync(join(dir, "node_modules", "khazad", "package.json"), "utf8"));
	const client = new Client({ name: "khazad-smoke", version: "0.0.0" });

	await client.connect(
		new StdioClientTransport({
			command: join(dir, "node_modules", ".bin", "khazad"),
			args: ["mcp"],
			cwd: dir,
			env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", DATABASE_URL: REMOTE_DATABASE },
		}),
	);

	const { tools } = await client.listTools();

	strictEqual(client.getServerVersion()?.version, version);
	deepStrictEqual(
		tools.map(({ name }) => name),
		TOOLS.map(({ name }) => name),
	);

	await expectCall(client, "rules", { ruleId: "deep_offset" }, { isError: false, says: /deep_offset/ });
	await expectCall(client, "explain", { sql: "DELETE FROM users" }, { isError: true, says: /--allow-writes/ });
	await expectCall(client, "audit", {}, { isError: true, says: /unsafe_target/ });
	await client.close();
}

async function expectCall(
	client: Client,
	name: string,
	input: Record<string, unknown>,
	expected: { isError: boolean; says: RegExp },
): Promise<void> {
	const { content, isError } = await client.callTool({ name, arguments: input });

	match(JSON.stringify(content), expected.says);
	strictEqual(isError === true, expected.isError, `${name}: isError`);
}

await smoke(resolve(Bun.argv[2] ?? "."));
console.log("mcp smoke passed");
