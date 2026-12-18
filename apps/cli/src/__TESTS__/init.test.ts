import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { containerUrl, FIXTURES, startContainers, stopContainers } from "@packages/test/helpers";
import { loadConfig } from "../config/load-config.ts";
import { main, runCommand } from "../main.ts";
import { initCommand } from "./commands.ts";

const CONTAINERS_UP_TIMEOUT = 600_000;
const TIMEOUT = 60_000;
let url18 = "";
let dir = "";

beforeAll(() => {
	startContainers();
	url18 = containerUrl(18) ?? "";
}, CONTAINERS_UP_TIMEOUT);

afterAll(() => {
	stopContainers();
}, CONTAINER_STOP_TIMEOUT);

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "khazad-init-"));
	mkdirSync(join(dir, ".git"));
	cpSync(join(FIXTURES, "drizzle-app"), join(dir, "app"), {
		recursive: true,
		filter: (source) => !source.includes("node_modules"),
	});
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("khazad init", () => {
	test(
		"in a copy of the drizzle fixture app writes a config that probe accepts",
		async () => {
			const app = join(dir, "app");

			expect(await main(["init"], app)).toBe(0);

			const loaded = await loadConfig(app, undefined);
			const printed = JSON.parse(await runCommand(initCommand, ["--force", "--json"], app));

			expect(printed.result.gitignore).toEqual([".khazad/*", "!.khazad/baseline.json"]);

			expect(loaded?.path).toBe(join(dir, "khazad.config.ts"));
			expect(loaded?.config).toEqual({
				schemaVersion: 1,
				database: { env: "DATABASE_URL" },
				drizzle: { repo: "app", schema: ["app/src/schema.ts"] },
			});

			process.env.DATABASE_URL = url18;

			expect(await main(["probe"], app)).toBe(0);
		},
		TIMEOUT,
	);

	test("refuses to overwrite a config without --force, replaces it with it", async () => {
		const path = join(dir, "khazad.config.ts");

		writeFileSync(path, "export default { schemaVersion: 1, failOn: 'any' };\n");

		expect(await main(["init"], dir)).toBe(2);
		expect(readFileSync(path, "utf8")).toContain("failOn");

		expect(await main(["init", "--force"], dir)).toBe(0);
		expect(readFileSync(path, "utf8")).not.toContain("failOn");
	});

	test("without drizzle config still writes a valid config", async () => {
		expect(await main(["init"], dir)).toBe(0);
		expect(existsSync(join(dir, "khazad.config.ts"))).toBe(true);
		expect((await loadConfig(dir, undefined))?.config).toEqual({
			schemaVersion: 1,
			database: { env: "DATABASE_URL" },
		});
	});
});
