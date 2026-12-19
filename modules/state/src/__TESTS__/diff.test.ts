import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvelope, successEnvelope } from "@packages/contract/envelope";
import type { CommandContext, CommandFinding, OptionValues } from "@packages/kit/command";
import { silentProgress } from "@packages/tui/progress";
import { plainUi } from "@packages/tui/ui";
import { diffCommand } from "../commands/diff.ts";
import { diffFindings } from "../domain/diff.ts";
import { regressionsOf } from "../services/regressions.ts";
import { recordRun } from "../services/run-recorder.ts";

interface Seen {
	rule: "seq_scan_selective_filter" | "estimate_off";
	fingerprint: string;
	statement: string;
	buffers?: number;
}

const A: Seen = {
	rule: "seq_scan_selective_filter",
	fingerprint: "f1:aaaaaaaaaaaaaaaa",
	statement: "s1:1111111111111111",
	buffers: 1000,
};
const B: Seen = {
	rule: "estimate_off",
	fingerprint: "f1:bbbbbbbbbbbbbbbb",
	statement: "s1:2222222222222222",
	buffers: 500,
};

let dir = "";
let stateDir = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "khazad-diff-"));
	mkdirSync(join(dir, ".git"));
	stateDir = join(dir, ".khazad");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function record(id: string, findings: Seen[], verdicts: string[] = []): void {
	recordRun(
		stateDir,
		{ command: "investigate", findings, statements: findings.map((finding) => finding.statement), verdicts },
		{ now: () => new Date(Date.UTC(2026, 11, 18, 10, 0, 0)), id: () => id },
	);
}

function acceptAll(findings: Seen[]): void {
	mkdirSync(stateDir, { recursive: true });

	writeFileSync(
		join(stateDir, "baseline.json"),
		JSON.stringify({
			schemaVersion: 1,
			findings: findings.map(({ fingerprint, rule, buffers }) => ({
				fingerprint,
				rule,
				buffers,
				acceptedAt: "2026-12-18T10:00:00.000Z",
			})),
			fine: [],
		}),
	);
}

async function diff(positionals: string[], values: OptionValues = {}) {
	const context: CommandContext<unknown> = {
		connect: async () => undefined,
		databaseUrl: () => "",
		values: { "state-dir": stateDir, tolerance: "25", ...values },
		positionals,
		cwd: dir,
		ui: plainUi,
		progress: silentProgress,
	};

	return diffCommand.run(context);
}

function finding({ rule, fingerprint, buffers }: Seen): CommandFinding {
	return { rule, fingerprint, buffers, hint: "h" };
}

describe("diffFindings", () => {
	test("splits new, fixed, worsened and unchanged by fingerprint", () => {
		const result = diffFindings(
			[A, B],
			[
				{ ...B, buffers: 5000 },
				{ ...A, fingerprint: "f1:cccccccccccccccc" },
			],
			25,
		);

		expect(result.new.map((entry) => entry.fingerprint)).toEqual(["f1:cccccccccccccccc"]);
		expect(result.fixed.map((entry) => entry.fingerprint)).toEqual([A.fingerprint]);
		expect(result.worsened).toEqual([{ fingerprint: B.fingerprint, rule: B.rule, before: 500, after: 5000 }]);
		expect(result.unchanged).toEqual([]);
	});

	test("buffers within the tolerance, or growing under the floor, are not worsened", () => {
		expect(diffFindings([A], [{ ...A, buffers: 1249 }], 25).unchanged).toHaveLength(1);
		expect(diffFindings([A], [{ ...A, buffers: 1251 }], 25).worsened).toHaveLength(1);
		expect(diffFindings([{ ...A, buffers: 10 }], [{ ...A, buffers: 90 }], 25).worsened).toHaveLength(0);
	});

	test("a finding with no recorded buffers is unchanged, never worsened", () => {
		expect(diffFindings([{ ...A, buffers: undefined }], [{ ...A, buffers: 99999 }], 25).unchanged).toHaveLength(1);
	});
});

describe("khazad diff", () => {
	test("resolves run ids, last and baseline, and lists new and fixed", async () => {
		record("run1", [A]);
		record("run2", [B]);
		acceptAll([A]);

		const output = await diff(["run1", "last"]);
		const json = output.json as { new: { fingerprint: string }[]; fixed: { fingerprint: string }[] };

		expect(json.new.map((entry) => entry.fingerprint)).toEqual([B.fingerprint]);
		expect(json.fixed.map((entry) => entry.fingerprint)).toEqual([A.fingerprint]);
		expect(output.findings?.map((entry) => entry.fingerprint)).toEqual([B.fingerprint]);

		const againstBaseline = (await diff(["baseline", "last"])).json as { new: unknown[]; fixed: unknown[] };

		expect(againstBaseline.new).toHaveLength(1);
		expect(againstBaseline.fixed).toHaveLength(1);
	});

	test("a worsened finding beyond --tolerance is reported, a tolerated one is not", async () => {
		record("run1", [A]);
		record("run2", [{ ...A, buffers: 1300 }]);

		expect(((await diff(["run1", "run2"])).json as { worsened: unknown[] }).worsened).toHaveLength(1);
		expect(((await diff(["run1", "run2"], { tolerance: "40" })).json as { worsened: unknown[] }).worsened).toHaveLength(
			0,
		);
	});

	test("more rejected verdicts is a worsened verdict trend", async () => {
		record("run1", [A], ["keep"]);
		record("run2", [A], ["keep", "reject"]);

		expect(((await diff(["run1", "run2"])).json as { verdicts: { worsened: boolean } }).verdicts.worsened).toBe(true);
	});

	test("its JSON validates against the contract", async () => {
		record("run1", [A]);
		record("run2", [B]);

		const envelope = successEnvelope("diff", (await diff(["run1", "run2"])).json, undefined);

		expect(() => parseEnvelope(JSON.parse(JSON.stringify(envelope)))).not.toThrow();
	});

	test("an unknown run, a missing argument and a bad tolerance are usage errors", async () => {
		record("run1", [A]);

		await expect(diff(["run1", "nope"])).rejects.toThrow('no recorded run "nope"');
		await expect(diff(["run1"])).rejects.toThrow("two runs");
		await expect(diff(["run1", "last"], { tolerance: "-1" })).rejects.toThrow("--tolerance");
	});
});

describe("regressionsOf", () => {
	test("an accepted finding passes, an unaccepted or fingerprintless one is new", () => {
		acceptAll([A]);

		const result = regressionsOf(stateDir, [finding(A), finding(B), { rule: "estimate_off", hint: "h" }]);

		expect(result.map((entry) => [entry.reason, entry.finding.fingerprint])).toEqual([
			["new", B.fingerprint],
			["new", undefined],
		]);
	});

	test("an accepted finding with buffers beyond the tolerance is worsened, within it is not", () => {
		acceptAll([A]);

		expect(regressionsOf(stateDir, [finding({ ...A, buffers: 1200 })])).toEqual([]);
		expect(regressionsOf(stateDir, [finding({ ...A, buffers: 2000 })]).map((entry) => entry.reason)).toEqual([
			"worsened",
		]);
	});

	test("with no baseline file every finding is new", () => {
		expect(regressionsOf(stateDir, [finding(A)])).toHaveLength(1);
	});
});
