import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { KhazadConfig } from "@packages/contract/config";
import type { OptionValues } from "@packages/kit/command";
import { applyConfig, ignoreFindings, resolveUrl } from "../config/apply-config.ts";
import { ConfigError } from "../config/config-error.ts";
import { loadConfig } from "../config/load-config.ts";
import { scaffoldConfig } from "../config/scaffold-config.ts";
import { main } from "../main.ts";

let dir = "";
let savedUrl: string | undefined;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "khazad-config-"));
	mkdirSync(join(dir, ".git"));
	savedUrl = process.env.DATABASE_URL;
	delete process.env.DATABASE_URL;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });

	if (savedUrl === undefined) delete process.env.DATABASE_URL;
	else process.env.DATABASE_URL = savedUrl;
});

function configOf(partial: Omit<KhazadConfig, "schemaVersion">): KhazadConfig {
	return { schemaVersion: 1, ...partial };
}

let written = 0;

function writeConfig(body: string, name = "khazad.config.ts"): string {
	const path = join(dir, name);

	writeFileSync(path, body);

	return path;
}

function loadFresh(body: string): ReturnType<typeof loadConfig> {
	written += 1;
	const name = `fresh-${written}.config.ts`;

	writeConfig(body, name);

	return loadConfig(dir, name);
}

async function codeOf(work: Promise<unknown>): Promise<string | undefined> {
	try {
		await work;
	} catch (error) {
		return error instanceof ConfigError ? error.code : `not a ConfigError: ${String(error)}`;
	}

	return undefined;
}

describe("loadConfig", () => {
	test("loads khazad.config.ts from the git root, from a subdirectory", async () => {
		writeConfig('export default { schemaVersion: 1, failOn: "any" };');
		mkdirSync(join(dir, "apps", "api"), { recursive: true });

		const loaded = await loadConfig(join(dir, "apps", "api"), undefined);

		expect(loaded?.failOn).toBe("any");
	});

	test("returns nothing when there is no config file", async () => {
		expect(await loadConfig(dir, undefined)).toBeUndefined();
	});

	test("--config points at another file, relative to the working directory", async () => {
		writeConfig('export default { schemaVersion: 1, failOn: "any" };', "ci.config.ts");

		const loaded = await loadConfig(dir, "ci.config.ts");

		expect(loaded?.failOn).toBe("any");
	});

	test("--config on a missing file is a typed error", async () => {
		expect(await codeOf(loadConfig(dir, "nope.config.ts"))).toBe("config_not_found");
	});

	test("an unknown key is a typed error", async () => {
		writeConfig("export default { schemaVersion: 1, colour: 'red' };");

		expect(await codeOf(loadConfig(dir, undefined))).toBe("config_unknown_key");
	});

	test("an unknown nested key is a typed error", async () => {
		writeConfig("export default { schemaVersion: 1, drizzle: { repo: '.', folder: 'x' } };");

		expect(await codeOf(loadConfig(dir, undefined))).toBe("config_unknown_key");
	});

	test("a non-local literal URL is a typed error", async () => {
		writeConfig('export default { schemaVersion: 1, database: { url: "postgres://u:p@db.example.com:5432/app" } };');

		expect(await codeOf(loadConfig(dir, undefined))).toBe("config_url_not_local");
	});

	test("a production looking literal URL is a typed error", async () => {
		writeConfig('export default { schemaVersion: 1, database: { url: "postgres://u:p@localhost:5432/app_prod" } };');

		expect(await codeOf(loadConfig(dir, undefined))).toBe("config_url_not_local");
	});

	test("a local literal URL and an env name are accepted", async () => {
		writeConfig('export default { schemaVersion: 1, database: { url: "postgres://u:p@localhost:5432/app" } };');

		expect((await loadConfig(dir, undefined))?.database).toEqual({
			url: "postgres://u:p@localhost:5432/app",
		});

		const named = await loadFresh('export default { schemaVersion: 1, database: { env: "LOCAL_DB" } };');

		expect(named?.database).toEqual({ env: "LOCAL_DB" });
	});

	test("a missing or unsupported schemaVersion is a typed error", async () => {
		expect(await codeOf(loadFresh("export default { failOn: 'any' };"))).toBe("config_invalid");
		expect(await codeOf(loadFresh("export default { schemaVersion: 2 };"))).toBe("config_invalid");
	});

	test("an unknown rule id in failOn or ignore is a typed error", async () => {
		expect(await codeOf(loadFresh('export default { schemaVersion: 1, failOn: "no_such_rule" };'))).toBe(
			"config_invalid",
		);
		expect(await codeOf(loadFresh('export default { schemaVersion: 1, ignore: [{ rule: "no_such_rule" }] };'))).toBe(
			"config_invalid",
		);
	});

	test("a file without default export, or one that throws, is a typed error", async () => {
		expect(await codeOf(loadFresh("export const x = 1;"))).toBe("config_invalid");
		expect(await codeOf(loadFresh("throw new Error('boom');"))).toBe("config_unreadable");
	});
});

describe("precedence flag > config > default", () => {
	const valued = (values: OptionValues, config: KhazadConfig | undefined, key: string) =>
		applyConfig(values, config, ["repo", "schema"])[key];

	test("fail-on", () => {
		const config = configOf({ failOn: "any" });

		expect(valued({ "fail-on": "stale_stats" }, config, "fail-on")).toBe("stale_stats");
		expect(valued({}, config, "fail-on")).toBe("any");
		expect(valued({}, undefined, "fail-on")).toBe("none");
	});

	test("timeout", () => {
		const config = configOf({ thresholds: { statementTimeout: "5s" } });

		expect(valued({ timeout: "9s" }, config, "timeout")).toBe("9s");
		expect(valued({}, config, "timeout")).toBe("5s");
		expect(valued({}, undefined, "timeout")).toBe("30s");
	});

	test("lock-timeout", () => {
		const config = configOf({ thresholds: { lockTimeout: "1s" } });

		expect(valued({ "lock-timeout": "4s" }, config, "lock-timeout")).toBe("4s");
		expect(valued({}, config, "lock-timeout")).toBe("1s");
		expect(valued({}, undefined, "lock-timeout")).toBe("2s");
	});

	test("repo", () => {
		const config = configOf({ drizzle: { repo: "apps/api" } });

		expect(valued({ repo: "other" }, config, "repo")).toBe("other");
		expect(valued({}, config, "repo")).toBe("apps/api");
		expect(valued({}, undefined, "repo")).toBeUndefined();
	});

	test("schema", () => {
		const config = configOf({ drizzle: { schema: ["src/a.ts", "src/b.ts"] } });

		expect(valued({ schema: ["x.ts"] }, config, "schema")).toEqual(["x.ts"]);
		expect(valued({}, config, "schema")).toEqual(["src/a.ts", "src/b.ts"]);
		expect(valued({}, undefined, "schema")).toBeUndefined();
	});

	test("app-role and sensitive-columns", () => {
		const config = configOf({ security: { appRole: "app", sensitiveColumns: ["ssn"] } });
		const filled = (values: OptionValues, from: KhazadConfig | undefined) =>
			applyConfig(values, from, ["app-role", "sensitive-columns"]);

		expect(filled({ "app-role": "web" }, config)["app-role"]).toBe("web");
		expect(filled({}, config)).toMatchObject({ "app-role": "app", "sensitive-columns": ["ssn"] });
		expect(filled({}, undefined)["app-role"]).toBeUndefined();
		expect(applyConfig({}, config, [])["app-role"]).toBeUndefined();
	});

	test("repo and schema fill only the commands that declare them", () => {
		const config = configOf({ drizzle: { repo: "apps/api", schema: ["a.ts"] } });

		expect(applyConfig({}, config, [])).toEqual({ "fail-on": "none", timeout: "30s", "lock-timeout": "2s" });
	});

	test("url", () => {
		process.env.DATABASE_URL = "postgres://u:p@localhost:5432/from_env";
		process.env.KHAZAD_TEST_DB = "postgres://u:p@localhost:5432/from_named_env";
		const literal = configOf({ database: { url: "postgres://u:p@localhost:5432/from_config" } });
		const named = configOf({ database: { env: "KHAZAD_TEST_DB" } });

		expect(resolveUrl("postgres://u:p@localhost:5432/from_flag", literal, dir)).toEqual({
			url: "postgres://u:p@localhost:5432/from_flag",
			source: "--url",
		});
		expect(resolveUrl(undefined, literal, dir).url).toBe("postgres://u:p@localhost:5432/from_config");
		expect(resolveUrl(undefined, named, dir)).toEqual({
			url: "postgres://u:p@localhost:5432/from_named_env",
			source: "config database.env KHAZAD_TEST_DB",
		});
		expect(resolveUrl(undefined, undefined, dir)).toEqual({
			url: "postgres://u:p@localhost:5432/from_env",
			source: "env DATABASE_URL",
		});

		delete process.env.KHAZAD_TEST_DB;
	});

	test("a named env var that is not set fails closed instead of falling back", () => {
		process.env.DATABASE_URL = "postgres://u:p@localhost:5432/from_env";

		expect(() => resolveUrl(undefined, configOf({ database: { env: "KHAZAD_NOT_SET" } }), dir)).toThrow(
			/KHAZAD_NOT_SET/,
		);
	});
});

describe("ignore", () => {
	const findings = [
		{ rule: "stale_stats", hint: "analyze" },
		{ rule: "n_plus_one", hint: "batch" },
	];

	test("a rule-only entry drops that rule's findings", () => {
		const kept = ignoreFindings(findings, configOf({ ignore: [{ rule: "stale_stats" }] }));

		expect(kept.map((finding) => finding.rule)).toEqual(["n_plus_one"]);
	});

	test("an entry scoped to a table or a fingerprint drops nothing yet", () => {
		const config = configOf({
			ignore: [
				{ rule: "stale_stats", table: "events" },
				{ rule: "n_plus_one", fingerprint: "abc" },
			],
		});

		expect(ignoreFindings(findings, config)).toEqual(findings);
	});

	test("no config keeps every finding", () => {
		expect(ignoreFindings(findings, undefined)).toEqual(findings);
	});
});

describe("exit code", () => {
	test("an unknown key exits 2 before any connection", async () => {
		writeConfig("export default { schemaVersion: 1, colour: 'red' };", "unknown-key.config.ts");

		expect(await main(["probe", "--config", "unknown-key.config.ts"], dir)).toBe(2);
	});

	test("a non-local URL exits 2, not 3, before any connection", async () => {
		writeConfig(
			'export default { schemaVersion: 1, database: { url: "postgres://u:p@db.example.com:5432/app" } };',
			"remote.config.ts",
		);

		expect(await main(["probe", "--config", "remote.config.ts"], dir)).toBe(2);
	});

	test("a config does not relax the guard: a named env var holding a remote URL exits 3", async () => {
		process.env.KHAZAD_REMOTE_DB = "postgres://u:p@db.example.com:5432/app";
		writeConfig('export default { schemaVersion: 1, database: { env: "KHAZAD_REMOTE_DB" } };', "env.config.ts");

		expect(await main(["probe", "--config", "env.config.ts"], dir)).toBe(3);

		delete process.env.KHAZAD_REMOTE_DB;
	});
});

describe("scaffoldConfig", () => {
	test("reads the schema list of a drizzle.config.json, past the migrations schema", () => {
		writeConfig(
			JSON.stringify({ migrations: { schema: "drizzle" }, schema: ["./src/users.ts", "./src/orders.ts"] }),
			"drizzle.config.json",
		);

		const { config, drizzleConfig } = scaffoldConfig(dir);

		expect(drizzleConfig).toBe("drizzle.config.json");
		expect(config.drizzle).toEqual({ repo: ".", schema: ["src/users.ts", "src/orders.ts"] });
	});

	test("a glob becomes the files it matches, the config never holds one", () => {
		const app = join(dir, "apps", "api");

		for (const file of [
			"src/schema/users.ts",
			"src/schema/orders.ts",
			"src/schema/orders.d.ts",
			"src/schema/notes.md",
		]) {
			mkdirSync(dirname(join(app, file)), { recursive: true });
			writeFileSync(join(app, file), "");
		}

		writeFileSync(join(app, "drizzle.config.ts"), 'export default { schema: ["./src/schema/*", "./src/auth.ts"] };');

		expect(scaffoldConfig(app).config.drizzle).toEqual({
			repo: "apps/api",
			schema: ["apps/api/src/schema/orders.ts", "apps/api/src/schema/users.ts", "apps/api/src/auth.ts"],
		});
	});

	test("a glob above the drizzle config is followed, one that matches nothing leaves the schema out", () => {
		const app = join(dir, "app");

		mkdirSync(join(dir, "db"), { recursive: true });
		mkdirSync(app, { recursive: true });
		writeFileSync(join(dir, "db", "users.ts"), "");
		writeFileSync(join(app, "drizzle.config.ts"), 'export default { schema: "../db/*.ts" };');

		expect(scaffoldConfig(app).config.drizzle).toEqual({ repo: "app", schema: ["db/users.ts"] });

		writeFileSync(join(app, "drizzle.config.ts"), 'export default { schema: "./missing/*.ts" };');

		expect(scaffoldConfig(app).config.drizzle).toEqual({ repo: "app" });
	});
});
