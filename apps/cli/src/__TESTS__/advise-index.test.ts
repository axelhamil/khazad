import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { indexMeasurer } from "@modules/measure/index-measurer";
import { parseEnvelope } from "@packages/contract/envelope";
import { type CommandResult, outputSchemas } from "@packages/contract/outputs";
import { isObject } from "@packages/kit/values";
import { readIndexKeys } from "@packages/pg/catalog";
import { openSession } from "@packages/pg/connection";
import { assertMeasurableQuery } from "@packages/pg/guard";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { commitSql, FIXTURES } from "@packages/test/helpers";
import { type HypopgServer, startHypopgContainer } from "@packages/test/hypopg-server";
import { silentProgress } from "@packages/tui/progress";
import { plainUi } from "@packages/tui/ui";
import { SQL } from "bun";

const TIMEOUT = 120_000;
const CONTAINER_TIMEOUT = 300_000;
const MAIN = join(import.meta.dir, "..", "main.ts");
const DRIZZLE_APP = join(FIXTURES, "drizzle-app");
const EVENTS_SCHEMA = join(DRIZZLE_APP, "src", "events.ts");
const TENANT_QUERY = "SELECT id, created_at FROM events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20";
const INDEXED_QUERY =
	"SELECT id, created_at FROM indexed_events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20";
const SMALL_QUERY = "SELECT id, label FROM small_codes WHERE code = $1";
const FIXTURE_TABLES = `
	CREATE TABLE indexed_events AS SELECT * FROM events;
	CREATE INDEX indexed_events_tenant_created_idx ON indexed_events (tenant_id, created_at DESC);
	CREATE TABLE small_codes (id int PRIMARY KEY, code text NOT NULL, label text NOT NULL);
	INSERT INTO small_codes SELECT g, 'c' || g, 'label ' || g FROM generate_series(1, 40) g;
	ANALYZE indexed_events;
	ANALYZE small_codes;
	CREATE TABLE parted_events (id bigint, tenant_id int NOT NULL, payload text) PARTITION BY HASH (tenant_id);
	CREATE TABLE parted_events_0 PARTITION OF parted_events FOR VALUES WITH (MODULUS 4, REMAINDER 0);
	CREATE TABLE parted_events_1 PARTITION OF parted_events FOR VALUES WITH (MODULUS 4, REMAINDER 1);
	CREATE TABLE parted_events_2 PARTITION OF parted_events FOR VALUES WITH (MODULUS 4, REMAINDER 2);
	CREATE TABLE parted_events_3 PARTITION OF parted_events FOR VALUES WITH (MODULUS 4, REMAINDER 3);
	INSERT INTO parted_events SELECT g, g / 500, md5(g::text) FROM generate_series(1, 200000) g;
	ANALYZE parted_events;
	CREATE TABLE city_users (id int PRIMARY KEY, email text NOT NULL, city text NOT NULL);
	INSERT INTO city_users SELECT g, 'u' || g, CASE WHEN g % 500 = 0 THEN 'lyon' ELSE 'paris' END
	FROM generate_series(1, 200000) g;
	ANALYZE city_users;
	CREATE TABLE unvacuumed_scores (id int, score int NOT NULL) WITH (autovacuum_enabled = off);
	INSERT INTO unvacuumed_scores SELECT g, g % 100 FROM generate_series(1, 200000) g;
	ANALYZE unvacuumed_scores;`;

let server: HypopgServer | undefined;
let withHypopg = "";
let withoutHypopg = "";
let emptyWithHypopg = "";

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

async function adviseIndex(url: string, args: string[]): Promise<Run> {
	return khazad(["advise-index", "--url", url, ...args]);
}

async function adviceOf(url: string, args: string[]): Promise<Run & { advice: CommandResult<"advise-index"> }> {
	const run = await adviseIndex(url, [...args, "--json"]);
	const envelope = parseEnvelope(JSON.parse(run.stdout || "{}"));

	if (!envelope.ok) throw new Error(`advise-index failed: ${run.stderr}`);

	return { ...run, advice: outputSchemas["advise-index"].parse(envelope.result) };
}

async function loadDatabase(adminUrl: string, name: string, hypopg: boolean): Promise<string> {
	const url = new URL(adminUrl);

	url.pathname = `/${name}`;
	await commitSql(adminUrl, `CREATE DATABASE ${name}`);

	if (hypopg) await commitSql(url.href, "CREATE EXTENSION hypopg");

	await commitSql(url.href, await Bun.file(join(FIXTURES, "seed-events.sql")).text());
	await commitSql(url.href, FIXTURE_TABLES);

	return url.href;
}

async function indexList(url: string): Promise<string[]> {
	const client = new SQL({ url, max: 1 });

	try {
		const rows: { definition: string }[] =
			await client`SELECT indexdef AS definition FROM pg_indexes ORDER BY indexdef`;

		return rows.map((row) => row.definition);
	} finally {
		await client.close();
	}
}

function tenantArgs(...extra: string[]): string[] {
	return ["-e", TENANT_QUERY, "--params", "[7]", "--runs", "3", ...extra];
}

beforeAll(async () => {
	server = startHypopgContainer("khazad-test-advisor-pg18");
	withHypopg = await loadDatabase(server.url, "advisor", true);
	withoutHypopg = await loadDatabase(server.url, "advisor_plain", false);
	emptyWithHypopg = new URL(server.url).href.replace(/\/khazad$/, "/compare_setup");
	await commitSql(server.url, "CREATE DATABASE compare_setup");
	await commitSql(emptyWithHypopg, "CREATE EXTENSION hypopg");
}, CONTAINER_TIMEOUT);

afterAll(() => {
	server?.stop();
}, CONTAINER_STOP_TIMEOUT);

describe("advise-index on PostgreSQL 18 with hypopg", () => {
	test(
		"tenant events query: winner is (tenant_id, created_at DESC) with verdict keep and a drizzleLine",
		async () => {
			const { advice } = await adviceOf(withHypopg, tenantArgs("--repo", DRIZZLE_APP, "--schema", EVENTS_SCHEMA));

			expect(advice.method).toBe("hypopg");
			expect(advice.winner?.candidate).toEqual({
				table: "public.events",
				columns: [
					{ name: "tenant_id", order: "asc" },
					{ name: "created_at", order: "desc" },
				],
			});
			expect(advice.winner?.verdict.decision).toBe("keep");
			expect(advice.winner?.drizzleLine).toBe(
				'index("khazad_adv_events_tenant_id_created_at_desc").on(table.tenantId, table.createdAt.desc())',
			);
			expect(advice.winner?.ddl).toBe(
				'CREATE INDEX "khazad_adv_events_tenant_id_created_at_desc" ON "events" USING btree ("tenant_id","created_at" DESC NULLS FIRST);',
			);
		},
		TIMEOUT,
	);

	test(
		"a query without parameters: hypopg screening sees the hypothetical index and the winner is keep",
		async () => {
			const literal = "SELECT id, created_at FROM events WHERE tenant_id = 7 ORDER BY created_at DESC LIMIT 20";
			const { advice } = await adviceOf(withHypopg, ["-e", literal, "--runs", "3"]);

			expect(advice.method).toBe("hypopg");
			expect(advice.winner?.candidate.columns.map(({ name }) => name)).toEqual(["tenant_id", "created_at"]);
			expect(advice.winner?.verdict.decision).toBe("keep");
		},
		TIMEOUT,
	);

	test(
		"partitioned table: the winner is an index on the parent with the rollout note, never on one partition",
		async () => {
			const { advice } = await adviceOf(withHypopg, [
				"-e",
				"SELECT id FROM parted_events WHERE tenant_id = $1",
				"--params",
				"[4]",
				"--runs",
				"3",
			]);

			expect(advice.tried.map(({ ddl }) => ddl).filter((ddl) => /parted_events_\d/.test(ddl))).toEqual([]);
			expect(advice.winner?.ddl).toBe(
				'CREATE INDEX "khazad_adv_parted_events_tenant_id" ON "public"."parted_events" ("tenant_id")',
			);
			expect(advice.winner?.verdict.decision).toBe("keep");
			expect(advice.winner?.rollout).toContain("CONCURRENTLY");
		},
		TIMEOUT,
	);

	test(
		"a winner the repo's Drizzle cannot render is kept with its SQL, a null Drizzle line and the reason, exit 0",
		async () => {
			const { advice, code } = await adviceOf(withHypopg, [
				"-e",
				"SELECT id FROM parted_events WHERE tenant_id = $1",
				"--params",
				"[4]",
				"--runs",
				"3",
				"--repo",
				DRIZZLE_APP,
			]);

			expect(code).toBe(0);
			expect(advice.winner?.ddl).toContain('ON "public"."parted_events"');
			expect(advice.winner?.drizzleLine).toBeNull();
			expect(advice.winner?.renderError).toContain("no pgTable for public.parted_events");
		},
		TIMEOUT,
	);

	test(
		"the winner's verdict rule is printed and decided on buffers, not time",
		async () => {
			const { stdout, code } = await adviseIndex(withHypopg, tenantArgs());

			expect(code).toBe(0);
			expect(stdout).toContain('CREATE INDEX "khazad_adv_events_tenant_id_created_at_desc"');
			expect(stdout).toContain("rule: shared hit + read drop >= 10 %");
			expect(stdout).toContain("screening: hypopg");
		},
		TIMEOUT,
	);

	test(
		"table already indexed on the used columns: no winner, reason 'no candidate wins', exit 0",
		async () => {
			const { advice, code } = await adviceOf(withHypopg, ["-e", INDEXED_QUERY, "--params", "[7]"]);
			const duplicates = advice.tried.filter(({ ddl }) => ddl.includes('("tenant_id"'));

			expect(code).toBe(0);
			expect(advice.winner).toBeUndefined();
			expect(advice.reason).toBe("no candidate wins");
			expect(duplicates).toEqual([]);
		},
		TIMEOUT,
	);

	test(
		"small table where the planner ignores every index: no winner and no duplicate proposed",
		async () => {
			for (const url of [withHypopg, withoutHypopg]) {
				const { advice, code } = await adviceOf(url, ["-e", SMALL_QUERY, "--params", '["c7"]']);

				expect(code).toBe(0);
				expect(advice.winner).toBeUndefined();
				expect(advice.reason).toBe("no candidate wins");
				expect(advice.tried.filter(({ verdict }) => verdict.decision === "keep")).toEqual([]);
			}
		},
		TIMEOUT,
	);

	test(
		"without hypopg the method is 'all' and two runs give identical results",
		async () => {
			const decisions = (advice: CommandResult<"advise-index">) => ({
				winner: advice.winner?.ddl,
				tried: advice.tried.map(({ ddl, verdict }) => `${ddl} ${verdict.decision}`),
			});
			const first = await adviceOf(withoutHypopg, tenantArgs());
			const second = await adviceOf(withoutHypopg, tenantArgs());

			expect(first.advice.method).toBe("all");
			expect(first.advice.tried).toHaveLength(3);
			expect(decisions(second.advice)).toEqual(decisions(first.advice));
		},
		TIMEOUT,
	);

	test(
		"nothing persists: the database's index list is identical before and after",
		async () => {
			const before = await indexList(withHypopg);

			await adviceOf(withHypopg, tenantArgs());

			expect(await indexList(withHypopg)).toEqual(before);
		},
		TIMEOUT,
	);

	test(
		"--json output validates against the advise-index schema",
		async () => {
			const { stdout } = await adviceOf(withHypopg, tenantArgs());
			const printed: unknown = JSON.parse(stdout);
			const result = isObject(printed) && isObject(printed.result) ? printed.result : {};

			expect(parseEnvelope(printed).command).toBe("advise-index");
			expect(() =>
				parseEnvelope({ ...(isObject(printed) ? printed : {}), result: { ...result, winners: [] } }),
			).toThrow();
		},
		TIMEOUT,
	);

	test(
		"a skewed column: no win on the hot value, the cold one of --also-params wins and the verdict says so",
		async () => {
			const query = ["-e", "SELECT id, email FROM city_users WHERE city = $1", "--runs", "3"];
			const hotOnly = await adviceOf(withHypopg, [...query, "--params", '["paris"]']);
			const both = await adviseIndex(withHypopg, [...query, "--params", '["paris"]', "--also-params", '["lyon"]']);
			const { advice } = await adviceOf(withHypopg, [...query, "--params", '["paris"]', "--also-params", '["lyon"]']);

			expect(hotOnly.advice.winner).toBeUndefined();
			expect(advice.winner).toMatchObject({ params: ["lyon"], verdict: { decision: "keep" } });
			expect(advice.winner?.candidate.columns).toEqual([{ name: "city", order: "asc" }]);
			expect(both.stdout).toContain('KEEP: on ["lyon"]');
		},
		TIMEOUT,
	);

	test(
		"a covering index on a table never vacuumed: no silent reject, the reason names the VACUUM to run",
		async () => {
			const { advice } = await adviceOf(withHypopg, [
				"-e",
				"SELECT count(*) FROM unvacuumed_scores WHERE score = $1",
				"--params",
				"[75]",
				"--runs",
				"3",
			]);

			expect(advice.winner).toBeUndefined();
			expect(advice.tried[0]?.verdict).toMatchObject({
				rule: "visibility map set",
				vacuumFirst: "unvacuumed_scores",
			});
			expect(advice.reason).toContain("run VACUUM (ANALYZE) unvacuumed_scores");
		},
		TIMEOUT,
	);

	test(
		"--generic is refused with a usage error, exit 2",
		async () => {
			const { code } = await adviseIndex(withHypopg, tenantArgs("--generic"));

			expect(code).toBe(2);
		},
		TIMEOUT,
	);
});

describe("compare hypothetical pass on PostgreSQL 18 with hypopg", () => {
	test(
		"compare --index on a table created by --setup plans the hypothetical index",
		async () => {
			const run = await khazad([
				"compare",
				"--url",
				emptyWithHypopg,
				"--setup",
				join(FIXTURES, "seed-events.sql"),
				"-e",
				TENANT_QUERY,
				"--params",
				"[7]",
				"--runs",
				"1",
				"--index",
				"CREATE INDEX ON events (tenant_id, created_at DESC)",
				"--json",
			]);
			const envelope = parseEnvelope(JSON.parse(run.stdout || "{}"));
			const compare = envelope.ok ? outputSchemas.compare.parse(envelope.result) : undefined;

			expect(run.code).toBe(0);
			expect(compare?.hypothetical?.available).toBe(true);
			expect(compare?.hypothetical?.used?.length).toBe(1);
		},
		TIMEOUT,
	);
});

describe("index measurer and catalog on the reserved connection", () => {
	const openTestSession = () =>
		openSession({ resolved: { url: withHypopg, source: "test" }, statementTimeout: "30s", lockTimeout: "2s" });

	test(
		"a hypothetical index left on the connection by an earlier failure never reaches the next screening",
		async () => {
			const session = await openTestSession();

			try {
				await session.transaction("write", (tx) =>
					tx.rows("SELECT * FROM hypopg_create_index('CREATE INDEX ON events (tenant_id)')"),
				);

				const context = {
					connect: async () => session,
					values: { runs: "5" },
					positionals: [],
					cwd: FIXTURES,
					ui: plainUi,
					progress: silentProgress,
				};
				const query = assertMeasurableQuery(TENANT_QUERY, "test", false);

				const screen = () =>
					indexMeasurer.hypothetical(session, { context, query, params: [7] }, ["CREATE INDEX ON events (created_at)"]);
				const afterLeftover = await screen();
				const clean = await screen();

				expect(afterLeftover).toEqual(clean);
			} finally {
				await session.close();
			}
		},
		TIMEOUT,
	);

	test(
		"readIndexKeys reads key columns with their direction, an expression key, a partial predicate and the method",
		async () => {
			await commitSql(
				withHypopg,
				`CREATE TABLE keys_fixture (a int, b int, c int, d text);
				 CREATE INDEX keys_a_b_desc ON keys_fixture (a, b DESC) INCLUDE (c);
				 CREATE INDEX keys_lower_d ON keys_fixture (lower(d), a);
				 CREATE INDEX keys_partial ON keys_fixture (b) WHERE c > 0;
				 CREATE INDEX keys_hash ON keys_fixture USING hash (d);`,
			);
			const session = await openTestSession();

			try {
				const keys = await session.transaction("read", (tx) => readIndexKeys(tx, ["public.keys_fixture"]));

				expect(keys).toEqual([
					{
						name: "keys_a_b_desc",
						table: "public.keys_fixture",
						method: "btree",
						keys: [
							{ column: "a", order: "asc" },
							{ column: "b", order: "desc" },
						],
						unique: false,
						partial: undefined,
					},
					{
						name: "keys_hash",
						table: "public.keys_fixture",
						method: "hash",
						keys: [{ column: "d", order: "asc" }],
						unique: false,
						partial: undefined,
					},
					{
						name: "keys_lower_d",
						table: "public.keys_fixture",
						method: "btree",
						keys: [
							{ column: undefined, order: "asc" },
							{ column: "a", order: "asc" },
						],
						unique: false,
						partial: undefined,
					},
					{
						name: "keys_partial",
						table: "public.keys_fixture",
						method: "btree",
						keys: [{ column: "b", order: "asc" }],
						unique: false,
						partial: "(c > 0)",
					},
				]);
			} finally {
				await session.close();
				await commitSql(withHypopg, "DROP TABLE keys_fixture");
			}
		},
		TIMEOUT,
	);
});
