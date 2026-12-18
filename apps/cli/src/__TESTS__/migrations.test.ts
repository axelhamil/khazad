import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { FIXTURES, listAt } from "@packages/test/helpers";
import { main, runCommand } from "../main.ts";
import { migrationsCommand } from "./commands.ts";

const SET_NOT_NULL = join(FIXTURES, "eval", "migrations", "set-not-null");
const CWD = import.meta.dir;

let project = "";

afterEach(() => {
	if (project) rmSync(project, { recursive: true, force: true });

	project = "";
});

async function quietExit(argv: string[], cwd = CWD): Promise<number> {
	const write = process.stderr.write.bind(process.stderr);

	process.stderr.write = () => true;

	return main(argv, cwd).finally(() => {
		process.stderr.write = write;
	});
}

describe("khazad migrations lint", () => {
	test("--json reports each change with its lock and the finding at its migration line, without a database", async () => {
		const envelope = parseEnvelope(
			JSON.parse(await runCommand(migrationsCommand, ["lint", SET_NOT_NULL, "--json"], CWD)),
		);
		const findings = listAt(envelope.result, "findings");

		expect(envelope.connection).toBeUndefined();
		expect(findings).toMatchObject([
			{ rule: "set_not_null_scan", location: { file: join(SET_NOT_NULL, "0001_require_nickname.sql"), line: 1 } },
		]);
		expect(listAt(envelope.result, "migrations", 1, "changes")).toMatchObject([
			{ lock: "AccessExclusiveLock", scan: true, rewrite: false },
		]);
	});

	test("--sarif writes the finding at its migration file, relative to the git root", async () => {
		const sarif = await runCommand(migrationsCommand, ["lint", SET_NOT_NULL, "--sarif"], CWD);

		expect(sarif).toContain('"uri": "fixtures/eval/migrations/set-not-null/0001_require_nickname.sql"');
	});

	test("--fail-on exits 1 on a migration finding, and a bad version or directory exits 2", async () => {
		expect(await quietExit(["migrations", "lint", SET_NOT_NULL, "--fail-on", "set_not_null_scan"])).toBe(1);
		expect(await quietExit(["migrations", "lint", SET_NOT_NULL, "--pg-version", "12"])).toBe(2);
		expect(await quietExit(["migrations", "lint", join(CWD, "no-such-dir")])).toBe(2);
		expect(await quietExit(["migrations", "check", SET_NOT_NULL])).toBe(2);
	});

	test("without [dir] it reads drizzle.migrations of khazad.config.ts", async () => {
		project = mkdtempSync(join(tmpdir(), "khazad-migrations-"));
		mkdirSync(join(project, ".git"));
		cpSync(SET_NOT_NULL, join(project, "db", "out"), { recursive: true });
		writeFileSync(
			join(project, "khazad.config.ts"),
			'export default { schemaVersion: 1, drizzle: { migrations: "db/out" } };\n',
		);

		const text = await runCommand(migrationsCommand, ["lint"], project);

		expect(text).toStartWith("migrations in db/out, PostgreSQL 18: 1 finding(s)");
	});

	test("two same kind changes in one ALTER TABLE each print their own fix", async () => {
		project = mkdtempSync(join(tmpdir(), "khazad-migrations-"));
		writeFileSync(
			join(project, "0001_require_names.sql"),
			"ALTER TABLE users ALTER COLUMN first_name SET NOT NULL, ALTER COLUMN last_name SET NOT NULL;\n",
		);

		const text = await runCommand(migrationsCommand, ["lint", project], CWD);

		expect(text).toContain("users_first_name_not_null");
		expect(text).toContain("users_last_name_not_null");
	});
});
