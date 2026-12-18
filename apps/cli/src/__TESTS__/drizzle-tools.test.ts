import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { at, FIXTURES, listAt } from "@packages/test/helpers";
import { drizzleDdlCommand, drizzleEnvCommand } from "./commands.ts";
import { runJson } from "./run-json.ts";

const repo = join(FIXTURES, "drizzle-app");

describe("drizzle without database", () => {
	test("drizzle-env reads versions, config, migrations and capabilities from the installed files", async () => {
		const output = await runJson(drizzleEnvCommand, ["--repo", repo]);

		expect(at(output, "drizzleOrm", "line")).toBe("0.x");
		expect(at(output, "drizzleKit", "version")).toMatch(/^0\.31\./);
		expect(at(output, "configs", 0, "casing")).toBe("snake_case");
		expect(at(output, "configs", 0, "migrationsTable")).toBe("__fixture_migrations");
		expect(at(output, "migrations", "format")).toBe("journal");
		expect(at(output, "migrations", "latest")).toBe("0001_users_score");
		expect(at(output, "capabilities", "indexMethods", "where")).toBe(true);
		expect(at(output, "capabilities", "indexMethods", "include")).toBe(false);
		expect(at(output, "capabilities", "migratorTransaction")).toBe("one transaction for all pending migrations");
		expect(at(output, "capabilities", "kitApi", "generateMigration")).toBe(true);
	});

	test("drizzle-ddl prints the partial index drizzle-kit would generate", async () => {
		const output = await runJson(drizzleDdlCommand, [
			join(FIXTURES, "snippets", "ddl-partial-index.ts"),
			"--repo",
			repo,
		]);

		expect(at(output, "casing")).toBe("snake_case");
		expect(listAt(output, "statements")).toEqual([
			`CREATE INDEX "users_lyon_score_idx" ON "users" USING btree ("score") WHERE "users"."city" = 'lyon';`,
		]);
		expect(listAt(output, "warnings")).toEqual([]);
	});
});
