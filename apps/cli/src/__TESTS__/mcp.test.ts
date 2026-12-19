import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { PACKAGE_ROOT } from "../package-root.ts";

const MAIN = join(import.meta.dir, "..", "main.ts");
const INITIALIZE = {
	jsonrpc: "2.0",
	id: 1,
	method: "initialize",
	params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
};

function start(...args: string[]) {
	return Bun.spawn([process.execPath, MAIN, "mcp", ...args], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
}

/** The first message the server sends, then everything it printed after it once it ended. */
async function readMessages(stream: ReadableStream<Uint8Array>) {
	const reader = stream.getReader();
	const read = async () => new TextDecoder().decode((await reader.read()).value);

	return { first: JSON.parse(await read()), rest: read };
}

describe("khazad mcp", () => {
	test("serves MCP on stdio at the version of the package and ends when the client leaves, with nothing else on stdout", async () => {
		const server = start();

		server.stdin.write(`${JSON.stringify(INITIALIZE)}\n`);
		server.stdin.flush();

		const { version } = await Bun.file(join(PACKAGE_ROOT, "package.json")).json();
		const { first, rest } = await readMessages(server.stdout);

		expect(first).toMatchObject({ id: 1, result: { serverInfo: { name: "khazad", version } } });

		server.stdin.end();

		expect(await server.exited).toBe(0);
		expect(await rest()).toBe("");
	});

	test("ends when it is asked to stop", async () => {
		const server = start();

		server.stdin.write(`${JSON.stringify(INITIALIZE)}\n`);
		server.stdin.flush();
		await readMessages(server.stdout);
		server.kill("SIGTERM");

		expect(await server.exited).toBe(0);
	});

	const refused = ["--json", "--sarif", "--record", "--fail-on=any", "--write", "--project=/nowhere/at/all"];

	test.each(refused)("refuses %s", async (option) => {
		const server = start(option);

		expect(await server.exited).toBe(2);
		expect(await new Response(server.stderr).text()).toContain("khazad mcp:");
	});
});
