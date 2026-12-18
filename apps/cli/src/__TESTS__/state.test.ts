import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { containerUrl, startContainers, stopContainers } from "@packages/test/helpers";
import { main } from "../main.ts";

const CONTAINERS_UP_TIMEOUT = 600_000;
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
}, CONTAINER_STOP_TIMEOUT);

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

const SECOND_QUERY = "SELECT id FROM state_rows WHERE id = 42";

async function failingNames(args: string[]): Promise<{ code: number; stderr: string }> {
	const write = process.stderr.write.bind(process.stderr);
	let stderr = "";

	process.stderr.write = (chunk: string | Uint8Array) => {
		stderr += chunk.toString();

		return true;
	};

	try {
		return { code: await main(args, dir), stderr };
	} finally {
		process.stderr.write = write;
	}
}

function explainQuery(query: string, ...extra: string[]): string[] {
	return ["explain", "--url", url18, "--setup", join(dir, "seed.sql"), "-e", query, "--runs", "2", ...extra];
}

describe("--fail-on new", () => {
	test(
		"fails only on the finding the baseline does not hold, then passes once it is accepted",
		async () => {
			expect(await main(explainQuery(QUERY, "--record"), dir)).toBe(0);
			expect(await main(["baseline", "accept", "--all-current"], dir)).toBe(0);

			const accepted = ledger()[0].findings.map((finding: { fingerprint: string }) => finding.fingerprint);

			expect(accepted.length).toBeGreaterThan(0);
			expect((await failingNames(explainQuery(QUERY, "--fail-on", "new"))).code).toBe(0);

			const second = await failingNames(explainQuery(SECOND_QUERY, "--fail-on", "new", "--record"));

			expect(second.code).toBe(1);
			expect(second.stderr).toContain("new finding");

			for (const fingerprint of accepted) expect(second.stderr).not.toContain(fingerprint);

			expect(await main(["baseline", "accept", "--all-current"], dir)).toBe(0);
			expect((await failingNames(explainQuery(SECOND_QUERY, "--fail-on", "new"))).code).toBe(0);
			expect((await failingNames(explainQuery(QUERY, "--fail-on", "new"))).code).toBe(0);
		},
		TIMEOUT,
	);

	test(
		"khazad diff reports the second finding as new between two recorded runs",
		async () => {
			expect(await main(explainQuery(QUERY, "--record"), dir)).toBe(0);
			expect(await main(explainQuery(SECOND_QUERY, "--record"), dir)).toBe(0);

			const [first, second] = ledger();
			const printed = await failingNames(["diff", first.id, second.id, "--json", "--fail-on", "any"]);

			expect(printed.code).toBe(second.findings.length > 0 ? 1 : 0);
		},
		TIMEOUT,
	);
});
