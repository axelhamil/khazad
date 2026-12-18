import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StatsSnapshotSchema } from "@packages/contract/stats-snapshot";
import { buildSeedScript } from "../services/seed-script.ts";

const SEED_FIXTURES = join(import.meta.dir, "..", "..", "..", "..", "fixtures", "eval", "seed");

describe("eval fixture of the seeded-scale defect", () => {
	test("seeded-orders.insert.sql is what the generator prints for snapshot.json with seed eval", () => {
		const snapshot = StatsSnapshotSchema.parse(JSON.parse(readFileSync(join(SEED_FIXTURES, "snapshot.json"), "utf8")));
		const { script } = buildSeedScript({ tables: snapshot.tables, seed: "eval", scale: 1 });

		expect(script).toBe(readFileSync(join(SEED_FIXTURES, "seeded-orders.insert.sql"), "utf8"));
	});
});
