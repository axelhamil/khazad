import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { containerUrl, startContainers, stopContainers } from "@packages/test/helpers";
import { main } from "../main.ts";

const CONTAINERS_UP_TIMEOUT = 600_000;
const CONTAINERS_DOWN_TIMEOUT = 60_000;
const TIMEOUT = 120_000;
const QUERY = "SELECT id FROM state_rows ORDER BY id LIMIT 20 OFFSET 150000";
let url18 = "";
let dir = "";

beforeAll(() => {
	startContainers();
	url18 = containerUrl(18) ?? "";
}, CONTAINERS_UP_TIMEOUT);

afterAll(() => {
	stopContainers();
}, CONTAINERS_DOWN_TIMEOUT);

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "khazad-state-cli-"));
	mkdirSync(join(dir, ".git"));
	writeFileSync(
		join(dir, "seed.sql"),
		"CREATE TABLE state_rows AS SELECT g AS id FROM generate_series(1, 200000) g;\n",
	);
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function explain(...extra: string[]): Promise<number> {
	return main(["explain", "--url", url18, "--setup", join(dir, "seed.sql"), "-e", QUERY, "--runs", "2", ...extra], dir);
}

function ledger() {
	return readFileSync(join(dir, ".khazad", "runs.jsonl"), "utf8")
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line));
}

describe("--record and khazad baseline", () => {
	test(
		"a run without --record writes nothing",
		async () => {
			expect(await explain()).toBe(0);
			expect(existsSync(join(dir, ".khazad"))).toBe(false);
		},
		TIMEOUT,
	);

	test(
		"two recorded runs of the same query carry the same fingerprints",
		async () => {
			expect(await explain("--record")).toBe(0);
			expect(await explain("--record")).toBe(0);

			const [first, second] = ledger();

			const deepOffset = (run: { findings: { rule: string }[] }) =>
				run.findings.filter((finding) => finding.rule === "deep_offset");

			expect(deepOffset(first)).toHaveLength(1);
			expect(deepOffset(first)).toEqual(deepOffset(second));
			expect(first.statements).toEqual(second.statements);
			expect(first.id).not.toBe(second.id);
		},
		TIMEOUT,
	);

	test(
		"the config state.record records without the flag, and baseline accept --all-current stores the findings",
		async () => {
			writeFileSync(join(dir, "khazad.config.ts"), "export default { schemaVersion: 1, state: { record: true } };\n");

			expect(await explain()).toBe(0);
			expect(await main(["baseline", "accept", "--all-current"], dir)).toBe(0);

			const baseline = JSON.parse(readFileSync(join(dir, ".khazad", "baseline.json"), "utf8"));

			expect(baseline.findings.map((entry: { rule: string }) => entry.rule)).toContain("deep_offset");
		},
		TIMEOUT,
	);
});
