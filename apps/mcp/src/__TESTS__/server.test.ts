import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { estimateTokens } from "@packages/agents/token-budget";
import { failureEnvelope, successEnvelope } from "@packages/contract/envelope";
import { type KhazadRequest, type KhazadRun, RUN_TIMEOUT_MINUTES } from "../khazad-process.ts";
import { openProject } from "../project.ts";
import { createServer } from "../server.ts";

const READ = "SELECT id FROM orders WHERE user_id = $1";
const WRITE = "UPDATE orders SET total = 0 WHERE user_id = $1";

const READ_TOOLS = ["audit", "explain", "investigate", "migrations-lint", "probe", "rules", "security", "statements"];
const BUILD_TOOLS = ["advise-index", "compare", "verify"];
const DML_TOOLS = ["advise-index", "compare", "explain", "investigate", "verify"];

let project = "";

beforeAll(() => {
	project = realpathSync(mkdtempSync(join(tmpdir(), "khazad-mcp-project-")));
	mkdirSync(join(project, ".git"));
	mkdirSync(join(project, "packages", "db"), { recursive: true });
});

afterAll(() => {
	rmSync(project, { recursive: true, force: true });
});

function ok(result: unknown = {}, exitCode = 0): KhazadRun {
	return { stdout: JSON.stringify(successEnvelope("explain", result, undefined), null, 2), stderr: "", exitCode };
}

function failed(code: "usage" | "unsafe_target" | "database", message: string): KhazadRun {
	return { stdout: JSON.stringify(failureEnvelope("explain", { code, message })), stderr: message, exitCode: 2 };
}

interface Options {
	allowWrites?: boolean;
	answer?: (request: KhazadRequest) => KhazadRun | Promise<KhazadRun>;
}

async function connect({ allowWrites = false, answer = () => ok() }: Options = {}) {
	const requests: KhazadRequest[] = [];
	const server = createServer({
		version: "9.8.7",
		allowWrites,
		project: openProject(project),
		run: async (request) => {
			requests.push(request);

			return answer(request);
		},
	});
	const client = new Client({ name: "test", version: "0.0.0" });
	const [near, far] = InMemoryTransport.createLinkedPair();

	await server.connect(far);
	await client.connect(near);

	const call = async (name: string, input: Record<string, unknown>) => {
		const result = await client.callTool({ name, arguments: input });
		const blocks = Array.isArray(result.content) ? result.content : [];
		const texts = blocks.map((block) => (block.type === "text" ? block.text : ""));

		return { isError: result.isError === true, texts };
	};

	return { client, requests, call };
}

async function annotated(allowWrites: boolean, hint: "readOnlyHint" | "destructiveHint"): Promise<string[]> {
	const { client } = await connect({ allowWrites });
	const { tools } = await client.listTools();

	return tools.filter((tool) => tool.annotations?.[hint] === true).map(({ name }) => name);
}

describe("what the server announces", () => {
	test("its real version and how to use the tools", async () => {
		const { client } = await connect();

		expect(client.getServerVersion()).toMatchObject({ name: "khazad", version: "9.8.7" });
		expect(client.getInstructions()).toContain("local");
	});

	test("read only: a tool that builds an index for real is not called read only, none is destructive", async () => {
		expect((await annotated(false, "readOnlyHint")).sort()).toEqual(READ_TOOLS);
		expect(await annotated(false, "destructiveHint")).toEqual([]);
	});

	test("--allow-writes: every tool that runs a write says so", async () => {
		const readOnly = await annotated(true, "readOnlyHint");

		expect((await annotated(true, "destructiveHint")).sort()).toEqual(DML_TOOLS);
		expect(readOnly.filter((name) => DML_TOOLS.includes(name) || BUILD_TOOLS.includes(name))).toEqual([]);
	});

	test("no input names a database, a file, a setup or a way to allow writes", async () => {
		const { client } = await connect({ allowWrites: true });
		const { tools } = await client.listTools();
		const inputs = tools.flatMap((tool) => Object.keys(tool.inputSchema.properties ?? {}));

		expect(inputs.filter((name) => /url|write|setup|analyze|file|out|snippet|drizzle|config/i.test(name))).toEqual([]);
		expect(tools.every((tool) => tool.inputSchema.additionalProperties === false)).toBe(true);
	});
});

describe("a call becomes one khazad run", () => {
	test("query on stdin, rewrite and index DDL in files, values glued to their option", async () => {
		const { call, requests } = await connect();

		await call("compare", {
			sql: READ,
			params: [7],
			runs: 3,
			candidateSql: "SELECT id FROM orders WHERE user_id = $1 LIMIT 5",
			indexes: ["CREATE INDEX ON orders (user_id)"],
			checkResults: true,
		});

		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatchObject({
			args: ["compare", "--params=[7]", "--runs=3", "--check-results"],
			stdin: READ,
			files: [
				{ option: "after-file", text: "SELECT id FROM orders WHERE user_id = $1 LIMIT 5" },
				{ option: "index-file", text: "CREATE INDEX ON orders (user_id)" },
			],
		});
	});

	test("a value that looks like an option stays a value", async () => {
		const { call, requests } = await connect();

		await call("verify", { sql: READ, indexes: ["CREATE INDEX ON t (a)"], tenantColumns: ["--url=postgres://evil"] });

		expect(requests[0]?.args).toEqual(["verify", "--tenant-column=--url=postgres://evil"]);
	});

	test("an unknown input is refused, nothing runs", async () => {
		const { call, requests } = await connect();
		const { isError, texts } = await call("audit", { url: "postgres://u:p@db.example.com/app" });

		expect(isError).toBe(true);
		expect(texts.join()).toContain("url");
		expect(requests).toEqual([]);
	});

	test.each(["compare", "verify"])("%s needs a candidate and names the inputs that give one", async (name) => {
		const { call, requests } = await connect();
		const { isError, texts } = await call(name, { sql: READ });

		expect(isError).toBe(true);
		expect(texts.join()).toContain("candidateSql or indexes");
		expect(requests).toEqual([]);
	});

	test("two calls at once run one after the other, so they do not disturb each other's measures", async () => {
		let running = 0;
		let most = 0;
		const { call } = await connect({
			answer: async () => {
				running += 1;
				most = Math.max(most, running);
				await Bun.sleep(5);
				running -= 1;

				return ok();
			},
		});

		await Promise.all([call("audit", {}), call("statements", {}), call("explain", { sql: READ })]);

		expect(most).toBe(1);
	});
});

describe("a directory input stays in the project of the server", () => {
	test("a package of the project is passed as an absolute path", async () => {
		const { call, requests } = await connect();

		await call("security", { repo: "packages/db" });

		expect(requests[0]?.args).toEqual(["security", `--repo=${join(project, "packages", "db")}`]);
	});

	test.each(["..", "/etc", "missing"])("%s is refused, nothing runs", async (repo) => {
		const { call, requests } = await connect();
		const { isError, texts } = await call("security", { repo });

		expect(isError).toBe(true);
		expect(texts.join()).toContain(project);
		expect(requests).toEqual([]);
	});
});

describe("writes", () => {
	test.each(DML_TOOLS)("%s refuses a write by default and says who can allow it, nothing runs", async (name) => {
		const { call, requests } = await connect();
		const { isError, texts } = await call(name, {
			sql: WRITE,
			...(["compare", "verify"].includes(name) && { indexes: ["x"] }),
		});

		expect(isError).toBe(true);
		expect(texts.join()).toContain("--allow-writes");
		expect(texts.join()).toContain("ask the user");
		expect(requests).toEqual([]);
	});

	test("a query that locks rows is refused like a write", async () => {
		const { call, requests } = await connect();
		const { isError, texts } = await call("explain", { sql: `${READ} FOR UPDATE` });

		expect(isError).toBe(true);
		expect(texts.join()).toContain("--allow-writes");
		expect(requests).toEqual([]);
	});

	test("a rewrite that writes is refused like the query", async () => {
		const { call, requests } = await connect();
		const { isError } = await call("compare", { sql: READ, candidateSql: WRITE });

		expect(isError).toBe(true);
		expect(requests).toEqual([]);
	});

	test("--allow-writes adds --write to a write only, a read keeps its read only transaction", async () => {
		const { call, requests } = await connect({ allowWrites: true });

		await call("explain", { sql: WRITE, params: [1] });
		await call("explain", { sql: READ, params: [1] });

		expect(requests.map(({ args }) => args)).toEqual([
			["explain", "--params=[1]", "--write"],
			["explain", "--params=[1]"],
		]);
	});
});

describe("what a result says", () => {
	test("a run whose findings match --fail-on of the config is a result, not an error", async () => {
		const { call } = await connect({ answer: () => ok({ findings: [1] }, 1) });

		expect((await call("explain", { sql: READ })).isError).toBe(false);
	});

	test("a remote database: ask the user for a local one, do not retry", async () => {
		const { call } = await connect({ answer: () => failed("unsafe_target", 'refused: host "db" is not local.') });
		const { isError, texts } = await call("audit", {});

		expect(isError).toBe(true);
		expect(texts[0]).toContain("is not local");
		expect(texts[1]).toContain("Ask the user for a local");
		expect(texts[1]).toContain("DATABASE_URL");
	});

	test("a run stopped by the time limit says what to change", async () => {
		const { call } = await connect({ answer: () => ({ stdout: "", stderr: "", exitCode: 143, stopped: "timeout" }) });
		const { isError, texts } = await call("investigate", { sql: READ });

		expect(isError).toBe(true);
		expect(texts.join()).toContain(`stopped after ${RUN_TIMEOUT_MINUTES} minutes`);
		expect(texts.join()).toContain("runs");
	});

	test.each(["timeout", "cancelled"] as const)(
		"a run stopped by %s: its statement can still be running",
		async (stopped) => {
			const { call } = await connect({ answer: () => ({ stdout: "", stderr: "", exitCode: 143, stopped }) });
			const { texts } = await call("explain", { sql: READ });

			expect(texts.join()).toContain("until its statement timeout");
			expect(texts.join()).not.toContain("was rolled back");
		},
	);

	test("a result too large for a client is cut, stays valid JSON and says what is missing", async () => {
		const rows = Array.from({ length: 400 }, (_, index) => ({ index, query: "x".repeat(500) }));
		const { call } = await connect({ answer: () => ok({ rows }) });
		const { isError, texts } = await call("statements", {});
		const kept: unknown = Reflect.get(Reflect.get(JSON.parse(texts[0] ?? ""), "result"), "rows");

		expect(isError).toBe(false);
		expect((texts[0] ?? "").length).toBeLessThanOrEqual(40_000);
		expect(Array.isArray(kept) && kept.length).toBeGreaterThan(0);
		expect(texts[1]).toContain("result.rows");
		expect(texts[1]).toContain("400");
	});

	test("a list and a text cut together are both named", async () => {
		const rows = Array.from({ length: 60 }, () => ({ definition: "x".repeat(2600) }));
		const { call } = await connect({ answer: () => ok({ rows }) });
		const { texts } = await call("statements", {});

		expect(texts[0]).not.toContain("x".repeat(2600));
		expect(texts[1]).toContain("of 60 items");
		expect(texts[1]).toContain("texts over");
	});

	const uncuttable: [string, unknown][] = [
		["nested lists", nested(6, 5)],
		["a wide object", Object.fromEntries(Array.from({ length: 4000 }, (_, index) => [`column_${index}`, "value"]))],
	];

	test.each(uncuttable)("%s no cut makes fit: a failure that says so, never over the ceiling", async (_, result) => {
		const { call } = await connect({ answer: () => ok(result) });
		const { isError, texts } = await call("investigate", { sql: READ });

		expect(estimateTokens(texts.join())).toBeLessThan(10_000);
		expect(isError).toBe(true);
		expect(texts.join()).toContain("too large");
		expect(texts.join()).toContain("khazad investigate");
	});
});

function nested(depth: number, width: number): unknown {
	return depth === 0 ? "leaf value" : Array.from({ length: width }, () => nested(depth - 1, width));
}
