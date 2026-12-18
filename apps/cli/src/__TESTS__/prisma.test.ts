import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageError } from "@packages/kit/errors";
import { importObject } from "@packages/kit/repo-modules";
import { isObject } from "@packages/kit/values";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { at, commitSql, FIXTURES, listAt } from "@packages/test/helpers";
import { type HypopgServer, startHypopgContainer } from "@packages/test/hypopg-server";
import { SQL } from "bun";
import { runCommand } from "../main.ts";
import { adviseIndexCommand, prismaCommand, prismaEnvCommand } from "./commands.ts";
import { runJson } from "./run-json.ts";

const TIMEOUT = 120_000;
const CONTAINER_TIMEOUT = 300_000;
const APP = join(FIXTURES, "prisma-app");
const SNIPPETS = join(FIXTURES, "snippets");
const EVAL = join(FIXTURES, "eval");

let server: HypopgServer | undefined;
let url = "";

beforeAll(async () => {
	server = startHypopgContainer("khazad-test-prisma-pg18");
	url = server.url;
	await commitSql(url, "CREATE EXTENSION hypopg");
	await commitSql(url, await Bun.file(join(EVAL, "schema.sql")).text());
	await commitSql(url, await Bun.file(join(EVAL, "seed.sql")).text());
	await commitSql(url, "ANALYZE");
}, CONTAINER_TIMEOUT);

afterAll(() => {
	server?.stop();
}, CONTAINER_STOP_TIMEOUT);

async function prismaClientLog(snippet: string): Promise<{ sql: string; params: unknown[] }[]> {
	const { PrismaClient } = await importObject(join(APP, "src", "generated", "prisma", "client.ts"));
	const { PrismaPg } = await importObject(Bun.resolveSync("@prisma/adapter-pg", APP));
	const run = (await importObject(snippet)).default;

	if (typeof PrismaClient !== "function" || typeof PrismaPg !== "function" || typeof run !== "function")
		throw new Error("the fixture app exports no PrismaClient or PrismaPg");

	const adapter: unknown = Reflect.construct(PrismaPg, [url]);
	const prisma: unknown = Reflect.construct(PrismaClient, [{ adapter, log: [{ emit: "event", level: "query" }] }]);
	const logged: { sql: string; params: unknown[] }[] = [];

	if (!isObject(prisma) || typeof prisma.$on !== "function" || typeof prisma.$disconnect !== "function")
		throw new Error("the fixture PrismaClient has no $on");

	prisma.$on("query", (event: unknown) => {
		if (isObject(event) && typeof event.query === "string" && typeof event.params === "string")
			logged.push({ sql: event.query, params: JSON.parse(event.params) });
	});

	try {
		await run({ prisma });
	} finally {
		await prisma.$disconnect();
	}

	return logged;
}

async function count(text: string): Promise<number> {
	const client = new SQL({ url, max: 1 });

	try {
		const [row] = await client.unsafe(text);

		return isObject(row) ? Number(row.count) : -1;
	} finally {
		await client.close();
	}
}

function repoWithoutAdapter(): string {
	const repo = mkdtempSync(join(tmpdir(), "khazad-prisma-no-adapter-"));
	const output = join(APP, "src", "generated", "prisma");

	mkdirSync(join(repo, "prisma"));
	mkdirSync(join(repo, "node_modules", "@prisma"), { recursive: true });
	symlinkSync(join(APP, "node_modules", "@prisma", "client"), join(repo, "node_modules", "@prisma", "client"));
	writeFileSync(
		join(repo, "package.json"),
		JSON.stringify({ name: "no-adapter", dependencies: { "@prisma/client": "7" } }),
	);
	writeFileSync(
		join(repo, "prisma", "schema.prisma"),
		`generator client {\n  provider = "prisma-client"\n  output   = "${output}"\n}\n\ndatasource db {\n  provider = "postgresql"\n}\n`,
	);

	return repo;
}

describe("prisma", () => {
	test("prisma-env reads the client, adapter, schema and generator from the installed files", async () => {
		const env = await runJson(prismaEnvCommand, ["--repo", APP]);

		expect(at(env, "client", "version")).toMatch(/^7\.10\./);
		expect(at(env, "adapter", "version")).toMatch(/^7\.10\./);
		expect(at(env, "provider")).toBe("postgresql");
		expect(at(env, "schema", "path")).toBe(join(APP, "prisma", "schema.prisma"));
		expect(at(env, "schema", "models")).toBe(3);
		expect(at(env, "generator", "client")).toBe(join(APP, "src", "generated", "prisma", "client.ts"));
		expect(at(env, "run", "supported")).toBe(true);
	});

	test(
		"record mode: the SQL and params are exactly what the Prisma client sends, no database needed",
		async () => {
			const snippet = join(SNIPPETS, "prisma-orders.ts");
			const output = await runJson(prismaCommand, [snippet, "--repo", APP, "--sql-only"]);
			const sent = await prismaClientLog(snippet);

			expect(at(output, "prisma", "mode")).toBe("record");
			expect(listAt(output, "groups").map((group) => ({ sql: at(group, "sql"), params: at(group, "params") }))).toEqual(
				sent,
			);
			expect(sent).toEqual([
				{
					sql: 'SELECT "public"."orders"."id", "public"."orders"."user_id", "public"."orders"."status", "public"."orders"."total", "public"."orders"."created_at" FROM "public"."orders" WHERE ("public"."orders"."user_id" = $1 AND "public"."orders"."created_at" >= $2) ORDER BY "public"."orders"."created_at" DESC LIMIT $3 OFFSET $4',
					params: [3, "2026-01-01T00:00:00.000Z", "2", "0"],
				},
			]);
		},
		TIMEOUT,
	);

	test(
		"--run: a loop of findUnique is one statement run 5 times, at its call site, and nothing is committed",
		async () => {
			const before = await count("SELECT count(*) FROM users");
			const output = await runJson(prismaCommand, [
				join(SNIPPETS, "prisma-run-loop.ts"),
				"--repo",
				APP,
				"--run",
				"--url",
				url,
				"--runs",
				"1",
			]);

			expect(at(output, "prisma", "mode")).toBe("run");
			expect(at(output, "captured")).toBe(6);
			expect(at(output, "groups", 0, "count")).toBe(5);
			expect(at(output, "groups", 0, "location")).toEqual({ file: "snippets/prisma-run-loop.ts", line: 3 });
			expect(at(output, "groups", 1, "sql")).toStartWith('INSERT INTO "public"."users"');
			expect(await count("SELECT count(*) FROM users")).toBe(before);
			expect(await count("SELECT count(*) FROM users WHERE id = 900001")).toBe(0);
		},
		TIMEOUT,
	);

	test(
		"--run --write: each write of the snippet is measured with the rows it changes, and nothing is committed",
		async () => {
			const before = await count("SELECT count(*) FROM orders WHERE status = 'late'");
			const args = ["--repo", APP, "--run", "--write", "--url", url, "--runs", "1"];
			const output = await runJson(prismaCommand, [join(SNIPPETS, "prisma-run-writes.ts"), ...args]);
			const changes = listAt(output, "measurements").map((item) => at(item, "explain", "custom", "changes", 0));

			expect(changes.map((change) => [at(change, "table"), Number(at(change, "updated")) > 0])).toEqual([
				["public.orders", true],
				["public.orders", false],
				["public.users", false],
			]);
			expect(at(changes[1], "deleted")).toBe(at(changes[0], "updated"));
			expect(await count("SELECT count(*) FROM orders WHERE status = 'late'")).toBe(before);
			expect(await count("SELECT count(*) FROM users WHERE id = 900001")).toBe(0);
		},
		TIMEOUT,
	);

	test(
		"--run without @prisma/adapter-pg in the repo is refused before any connection",
		async () => {
			const run = runCommand(
				prismaCommand,
				[join(SNIPPETS, "prisma-run-loop.ts"), "--repo", repoWithoutAdapter(), "--run", "--url", url],
				FIXTURES,
			);

			await expect(run).rejects.toBeInstanceOf(UsageError);
			await expect(run).rejects.toThrow("prisma --run needs @prisma/adapter-pg and pg installed");
		},
		TIMEOUT,
	);

	test(
		"advise-index --prisma renders the winner on the user_id column as @@index on the userId field",
		async () => {
			const advice = await runJson(adviseIndexCommand, [
				"--prisma",
				join(SNIPPETS, "prisma-orders-by-user.ts"),
				"--repo",
				APP,
				"--url",
				url,
				"--runs",
				"3",
			]);

			expect(at(advice, "winner", "candidate")).toEqual({
				table: "public.orders",
				columns: [{ name: "user_id", order: "asc" }],
			});
			expect(at(advice, "winner", "prismaLine")).toBe('@@index([userId], map: "khazad_adv_orders_user_id")');
			expect(at(advice, "winner", "drizzleLine")).toBeNull();
			expect(at(advice, "winner", "ddl")).toBe('CREATE INDEX "khazad_adv_orders_user_id" ON "orders"("user_id");');
		},
		TIMEOUT,
	);
});
