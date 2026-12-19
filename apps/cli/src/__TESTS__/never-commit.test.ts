import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isObject } from "@packages/kit/values";
import { runStatements } from "@packages/pg/connection";
import { containerUrl, FIXTURES } from "@packages/test/helpers";
import { SQL } from "bun";
import { runCommand } from "../main.ts";
import { drizzleCommand, explainCommand, verifyCommand } from "./commands.ts";
import { useContainers } from "./containers.ts";

const TIMEOUT = 60_000;
let url13 = "";
let url18 = "";
let scratch = "";

useContainers(() => {
	url13 = containerUrl(13) ?? "";
	url18 = containerUrl(18) ?? "";
	scratch = mkdtempSync(join(tmpdir(), "khazad-never-commit-"));
});

function setupFile(name: string, text: string): string {
	const path = join(scratch, name);

	writeFileSync(path, text);

	return path;
}

async function tableExists(name: string, url = url13): Promise<boolean> {
	const client = new SQL({ url, max: 1 });

	try {
		const [row] = await client.unsafe(`SELECT to_regclass('${name}') IS NOT NULL AS present`);

		return isObject(row) && row.present === true;
	} finally {
		await client.close();
	}
}

async function explainWithSetups(...setups: string[]): Promise<void> {
	await runCommand(
		explainCommand,
		["--url", url13, ...setups.flatMap((setup) => ["--setup", setup]), "-e", "SELECT 1", "--runs", "1"],
		scratch,
	);
}

describe("user SQL never commits", () => {
	test(
		"a COMMIT after a line comment ended by a lone carriage return is refused and nothing persists",
		async () => {
			const setup = setupFile("cr.sql", "CREATE TABLE leak_cr(id int); -- note\rCOMMIT;\n");

			await expect(explainWithSetups(setup)).rejects.toThrow(/transaction control/);
			expect(await tableExists("leak_cr")).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"a Drizzle whose transactions cannot become savepoints is refused before the snippet runs",
		async () => {
			const library = join(scratch, "node_modules", "drizzle-orm");
			const ran = join(scratch, "snippet-ran");
			const snippet = setupFile(
				"transaction.ts",
				`export default async ({ db }) => { await Bun.write("${ran}", ""); await db.transaction(async () => undefined); };\n`,
			);

			mkdirSync(library, { recursive: true });
			setupFile("package.json", '{"name":"app","dependencies":{"drizzle-orm":"0.0.1"}}');
			writeFileSync(
				join(library, "package.json"),
				'{"name":"drizzle-orm","version":"0.0.1","type":"module","exports":{".":"./index.js","./pg-core":"./index.js","./bun-sql":"./bun-sql.js"}}',
			);
			writeFileSync(join(library, "index.js"), "export const version = 1;\n");
			writeFileSync(
				join(library, "bun-sql.js"),
				"export const drizzle = ({ client }) => ({ transaction: async (work) => { await client.unsafe('CREATE TABLE leak_no_savepoint(id int)'); await work(); await client.unsafe('COMMIT'); } });\n",
			);

			await expect(
				runCommand(drizzleCommand, ["--url", url13, snippet, "--run", "--repo", scratch], scratch),
			).rejects.toThrow(/savepoint/);
			expect(existsSync(ran)).toBe(false);
			expect(await tableExists("leak_no_savepoint")).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"a --run snippet goes to the database of the config, not to DATABASE_URL",
		async () => {
			const project = mkdtempSync(join(tmpdir(), "khazad-config-run-"));
			const snippet = setupFile(
				"which.ts",
				"export default async ({ db, orm }) => { await db.execute(orm.sql`SELECT 1 / (current_database() = 'khazad_test')::int`); };\n",
			);
			const previous = process.env.DATABASE_URL;

			mkdirSync(join(project, ".git"));
			writeFileSync(
				join(project, "khazad.config.ts"),
				`export default { schemaVersion: 1, database: { url: ${JSON.stringify(url13)} } };\n`,
			);
			process.env.DATABASE_URL = url13.replace(/\/khazad_test$/, "/postgres");

			try {
				const printed = await runCommand(
					drizzleCommand,
					[snippet, "--run", "--runs", "1", "--repo", join(FIXTURES, "drizzle-app"), "--json"],
					project,
				);

				expect(printed).toContain("current_database");
			} finally {
				if (previous === undefined) delete process.env.DATABASE_URL;
				else process.env.DATABASE_URL = previous;
			}
		},
		TIMEOUT,
	);

	test(
		"setting standard_conforming_strings off in a setup is refused and nothing persists",
		async () => {
			const off = setupFile("scs-off.sql", "SET standard_conforming_strings = off;\n");
			const hidden = setupFile(
				"scs-hidden.sql",
				"CREATE TABLE leak_scs(id int);\nSELECT 'x\\' AS a, ' ; COMMIT; --';\nINSERT INTO leak_scs VALUES (1);\n",
			);

			await expect(explainWithSetups(off, hidden)).rejects.toThrow(/standard_conforming_strings/);
			expect(await tableExists("leak_scs")).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"standard_conforming_strings turned off by a name the guard cannot read is caught before the next setup",
		async () => {
			const off = setupFile("scs-dyn.sql", "SELECT set_config('standard_' || 'conforming_strings', 'off', true);\n");
			const hidden = setupFile(
				"scs-dyn-hidden.sql",
				"CREATE TABLE leak_scs_dyn(id int);\nSELECT 'x\\' AS a, ' ; COMMIT; --';\nINSERT INTO leak_scs_dyn VALUES (1);\n",
			);

			await expect(explainWithSetups(off, hidden)).rejects.toThrow(/standard_conforming_strings/);
			expect(await tableExists("leak_scs_dyn")).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"a database whose default is standard_conforming_strings off still lexes setups with it on",
		async () => {
			const client = new SQL({ url: url13, max: 1 });

			await client.unsafe("CREATE DATABASE legacy_scs");
			await client.unsafe("ALTER DATABASE legacy_scs SET standard_conforming_strings = off");
			await client.close();

			const legacy = url13.replace(/\/khazad_test$/, "/legacy_scs");
			const hidden = setupFile(
				"legacy.sql",
				"CREATE TABLE leak_legacy(id int);\nSELECT 'x\\' AS a, ' ; COMMIT; --';\nINSERT INTO leak_legacy VALUES (1);\n",
			);

			await runCommand(explainCommand, ["--url", legacy, "--setup", hidden, "-e", "SELECT 1", "--runs", "1"], scratch);

			const check = new SQL({ url: legacy, max: 1 });
			const [row] = await check.unsafe("SELECT to_regclass('leak_legacy') IS NULL AS gone");

			await check.close();
			expect(isObject(row) && row.gone).toBe(true);
		},
		TIMEOUT,
	);

	test.each([
		["run-commit-commented.ts", "leak_drizzle_commented"],
		["run-commit-later.ts", "leak_drizzle_later"],
	])(
		"a drizzle --run snippet whose %s sends COMMIT inside a statement is refused and nothing persists",
		async (snippet, table) => {
			await expect(
				runCommand(
					drizzleCommand,
					["--url", url13, join(FIXTURES, "snippets", snippet), "--run", "--repo", join(FIXTURES, "drizzle-app")],
					scratch,
				),
			).rejects.toThrow(/transaction control is owned by khazad/);
			expect(await tableExists(table)).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"drizzle --run setups are lexed with standard_conforming_strings on too",
		async () => {
			const off = setupFile(
				"drizzle-scs.sql",
				"SELECT set_config('standard_' || 'conforming_strings', 'off', true);\n",
			);
			const hidden = setupFile(
				"drizzle-scs-hidden.sql",
				"CREATE TABLE leak_drizzle_scs(id int);\nSELECT 'x\\' AS a, ' ; COMMIT; --';\n",
			);
			const args = [
				"--url",
				url13,
				join(FIXTURES, "snippets", "run-loop.ts"),
				"--run",
				"--repo",
				join(FIXTURES, "drizzle-app"),
			];

			await expect(runCommand(drizzleCommand, [...args, "--setup", off, "--setup", hidden], scratch)).rejects.toThrow(
				/standard_conforming_strings/,
			);
			expect(await tableExists("leak_drizzle_scs")).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"a COMMIT hidden by a non-ASCII dollar-quote tag is refused and nothing persists",
		async () => {
			const setup = setupFile(
				"dollar.sql",
				"CREATE TABLE leak_dollar(id int); SELECT $é$ $$ $é$; COMMIT; SELECT $$x$$;\n",
			);

			await expect(explainWithSetups(setup)).rejects.toThrow(/transaction control/);
			expect(await tableExists("leak_dollar")).toBe(false);
		},
		TIMEOUT,
	);

	test.each([
		["SET client_encoding = 'SJIS';\n", "leak_sjis"],
		["SELECT set_config('client_' || 'encoding', 'SJIS', true);\n", "leak_sjis_dynamic"],
	])(
		"a COMMIT hidden by client_encoding SJIS (%s) is refused and nothing persists",
		async (encoding, table) => {
			const off = setupFile(`${table}-encoding.sql`, encoding);
			const hidden = setupFile(
				`${table}.sql`,
				`CREATE TABLE ${table}(id int);\nSELECT E'\u0081\\'; COMMIT; SELECT 'x';\n`,
			);

			await expect(explainWithSetups(off, hidden)).rejects.toThrow(/client_encoding/);
			expect(await tableExists(table)).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"client_encoding in the URL is refused before connecting",
		async () => {
			const hidden = setupFile(
				"sjis-url.sql",
				"CREATE TABLE leak_sjis_url(id int);\nSELECT E'\u0081\\'; COMMIT; SELECT 'x';\n",
			);

			await expect(
				runCommand(
					explainCommand,
					["--url", `${url13}?client_encoding=SJIS`, "--setup", hidden, "-e", "SELECT 1", "--runs", "1"],
					scratch,
				),
			).rejects.toThrow(/not allowed/);
			expect(await tableExists("leak_sjis_url")).toBe(false);
		},
		TIMEOUT,
	);

	test.each([
		["run-commit-dollar.ts", "leak_drizzle_dollar", /transaction control/],
		["run-commit-sjis.ts", "leak_drizzle_sjis", /client_encoding/],
	])(
		"a drizzle --run snippet %s is refused and nothing persists",
		async (snippet, table, message) => {
			await expect(
				runCommand(
					drizzleCommand,
					["--url", url13, join(FIXTURES, "snippets", snippet), "--run", "--repo", join(FIXTURES, "drizzle-app")],
					scratch,
				),
			).rejects.toThrow(message);
			expect(await tableExists(table)).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"a script the splitter cuts wrong still cannot commit: the server runs one command per query",
		async () => {
			const client = new SQL({ url: url13, max: 1, prepare: false });
			const connection = await client.reserve();

			try {
				await connection.unsafe("BEGIN");
				await expect(
					runStatements(connection, ["CREATE TABLE leak_fooled(id int)", "SELECT 'fooled'; COMMIT; SELECT 1"]),
				).rejects.toThrow(/multiple commands/);
			} finally {
				await connection.unsafe("ROLLBACK").catch(() => undefined);
				connection.release();
				await client.close();
			}

			expect(await tableExists("leak_fooled")).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"a COMMIT after an identifier starting with a no-break space is refused and nothing persists",
		async () => {
			const setup = setupFile(
				"nbsp.sql",
				"CREATE TABLE leak_nbsp(id int); SELECT 1 AS \u00a0$$; COMMIT; SELECT 1 AS \u00a0$$;\n",
			);

			await expect(explainWithSetups(setup)).rejects.toThrow(/transaction control/);
			expect(await tableExists("leak_nbsp")).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"a drizzle --run snippet hiding a COMMIT after a no-break space is refused before it is sent",
		async () => {
			await expect(
				runCommand(
					drizzleCommand,
					[
						"--url",
						url13,
						join(FIXTURES, "snippets", "run-commit-nbsp.ts"),
						"--run",
						"--repo",
						join(FIXTURES, "drizzle-app"),
					],
					scratch,
				),
			).rejects.toThrow(/transaction control/);
			expect(await tableExists("leak_drizzle_nbsp")).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"setups keep a multi-action rule and a BEGIN ATOMIC function (PostgreSQL 14+) as one statement each",
		async () => {
			const setup = setupFile(
				"rule-atomic.sql",
				`CREATE TABLE ra_t(id int); CREATE TABLE ra_a(id int); CREATE TABLE ra_b(id int);
				 CREATE RULE ra_r AS ON INSERT TO ra_t DO ALSO (INSERT INTO ra_a VALUES (NEW.id); INSERT INTO ra_b VALUES (NEW.id));
				 CREATE FUNCTION ra_f(x int) RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT CASE WHEN x > 0 THEN 1 ELSE 0 END; END;
				 INSERT INTO ra_t VALUES (ra_f(5));\n`,
			);
			const output = await runCommand(
				explainCommand,
				[
					"--url",
					url18,
					"--setup",
					setup,
					"-e",
					"SELECT (SELECT count(*) FROM ra_a) + (SELECT count(*) FROM ra_b) AS n",
					"--runs",
					"1",
					"--json",
				],
				scratch,
			);

			expect(JSON.parse(output).ok).toBe(true);
			expect(await tableExists("ra_t", url18)).toBe(false);
		},
		TIMEOUT,
	);

	test.each([
		["run-commit-a1-param-begin.ts", "leak_splitter_a1"],
		["run-commit-a2-atomic-as-begin.ts", "leak_splitter_a2"],
		["run-commit-a3-name-begin.ts", "leak_splitter_a3"],
		["run-commit-a4-atomic-as-case.ts", "leak_splitter_a4"],
		["run-commit-a5-returns-table.ts", "leak_splitter_a5"],
	])(
		"a drizzle --run snippet %s gluing a COMMIT behind a function using begin or case as a name is refused and nothing persists",
		async (snippet, table) => {
			await expect(
				runCommand(
					drizzleCommand,
					["--url", url18, join(FIXTURES, "snippets", snippet), "--run", "--repo", join(FIXTURES, "drizzle-app")],
					scratch,
				),
			).rejects.toThrow(/transaction control/);
			expect(await tableExists(table, url18)).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"a drizzle --run snippet sending two commands in one parameterless execute is refused by the server",
		async () => {
			const failure = await runCommand(
				drizzleCommand,
				[
					"--url",
					url18,
					join(FIXTURES, "snippets", "run-two-commands.ts"),
					"--run",
					"--repo",
					join(FIXTURES, "drizzle-app"),
				],
				scratch,
			).then(
				() => undefined,
				(error: unknown) => error,
			);
			const cause = failure instanceof Error ? failure.cause : undefined;

			expect(cause instanceof Error ? cause.message : String(failure)).toContain("multiple commands");
			expect(await tableExists("leak_two_commands", url18)).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"verify with setups, a candidate index and its write cost samples leaves no table, index or row behind",
		async () => {
			const setup = setupFile(
				"verify-seed.sql",
				"CREATE TABLE leak_verify (id int PRIMARY KEY, tenant_id int NOT NULL);\nINSERT INTO leak_verify SELECT g, g % 50 FROM generate_series(1, 5000) g;\nANALYZE leak_verify;\n",
			);

			await runCommand(
				verifyCommand,
				[
					"--url",
					url13,
					"--setup",
					setup,
					"-e",
					"SELECT id FROM leak_verify WHERE tenant_id = $1",
					"--index",
					"CREATE INDEX leak_verify_tenant_idx ON leak_verify (tenant_id)",
					"--tenant-column",
					"tenant_id",
					"--runs",
					"1",
				],
				scratch,
			);

			expect(await tableExists("leak_verify")).toBe(false);
			expect(await tableExists("leak_verify_tenant_idx")).toBe(false);
		},
		TIMEOUT,
	);
});
