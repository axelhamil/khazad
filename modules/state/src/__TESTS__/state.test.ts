import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandContext, OptionValues } from "@packages/kit/command";
import { silentProgress } from "@packages/tui/progress";
import { plainUi } from "@packages/tui/ui";
import { baselineCommand } from "../commands/baseline.ts";
import { readLedger } from "../infrastructure/state-files.ts";
import { recordRun } from "../services/run-recorder.ts";

interface Finding {
	rule: "seq_scan_selective_filter" | "estimate_off" | "sql_raw_dynamic";
	fingerprint: string;
	statement?: string;
}

const FINDING_A = {
	rule: "seq_scan_selective_filter",
	fingerprint: "f1:aaaaaaaaaaaaaaaa",
	statement: "s1:1111111111111111",
} satisfies Finding;
const FINDING_B = {
	rule: "estimate_off",
	fingerprint: "f1:bbbbbbbbbbbbbbbb",
	statement: "s1:2222222222222222",
} satisfies Finding;
const SECURITY_FINDING = { rule: "sql_raw_dynamic", fingerprint: "f1:dddddddddddddddd" } satisfies Finding;
const FINE_STATEMENT = "s1:3333333333333333";

let dir = "";
let stateDir = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "khazad-state-"));
	mkdirSync(join(dir, ".git"));
	stateDir = join(dir, ".khazad");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function record(findings: Finding[], statements: string[], second = 0, command = "investigate"): void {
	recordRun(
		stateDir,
		{ command, findings, statements, verdicts: [] },
		{ now: () => new Date(Date.UTC(2026, 11, 18, 10, 0, second)), id: () => `run${second}` },
	);
}

async function baseline(positionals: string[], values: OptionValues = {}) {
	const context: CommandContext<unknown> = {
		connect: async () => undefined,
		databaseUrl: () => "",
		values: { "state-dir": stateDir, ...values },
		positionals,
		cwd: dir,
		ui: plainUi,
		progress: silentProgress,
	};
	const output = await baselineCommand.run(context);

	return output.json as {
		changed: number;
		warnings: string[];
		baseline: { findings: { fingerprint: string }[]; fine: { fingerprint: string }[] };
	};
}

describe("run ledger", () => {
	test("appends two runs and reads both back", () => {
		record([FINDING_A], [FINDING_A.statement], 0);
		record([], [FINE_STATEMENT], 1);

		const ledger = readLedger(stateDir);

		expect(ledger.warnings).toEqual([]);
		expect(ledger.runs.map((run) => run.id)).toEqual(["run0", "run1"]);
		expect(ledger.runs[0]?.rules).toEqual(["seq_scan_selective_filter"]);
		expect(ledger.runs[0]?.findings).toEqual([FINDING_A]);
	});

	test("skips a truncated last line with a warning and keeps the runs before it", () => {
		record([FINDING_A], [FINDING_A.statement], 0);
		appendFileSync(join(stateDir, "runs.jsonl"), '{"schemaVersion":1,"id":"cut","at":"2026-12');

		const ledger = readLedger(stateDir);

		expect(ledger.runs.map((run) => run.id)).toEqual(["run0"]);
		expect(ledger.warnings).toEqual(["runs.jsonl line 2 skipped: not valid JSON"]);
	});

	test("a run recorded after a truncated line starts on its own line", () => {
		record([FINDING_A], [FINDING_A.statement], 0);
		appendFileSync(join(stateDir, "runs.jsonl"), '{"schemaVersion":1,"id":"cut"');
		record([FINDING_B], [FINDING_B.statement], 2);

		const ledger = readLedger(stateDir);

		expect(ledger.runs.map((run) => run.id)).toEqual(["run0", "run2"]);
		expect(ledger.warnings).toHaveLength(1);
	});

	test("stores fingerprints and ids only", () => {
		record([FINDING_A], [FINDING_A.statement]);

		const text = readFileSync(join(stateDir, "runs.jsonl"), "utf8");

		expect(text.trim().split("\n")).toHaveLength(1);
		expect(Object.keys(JSON.parse(text)).sort()).toEqual([
			"at",
			"command",
			"findings",
			"id",
			"rules",
			"schemaVersion",
			"statements",
			"verdicts",
		]);
	});
});

describe("khazad baseline", () => {
	test("accept then list round trips in a temp dir", async () => {
		record([FINDING_A, FINDING_B], [FINDING_A.statement, FINDING_B.statement, FINE_STATEMENT]);

		const accepted = await baseline(["accept", FINDING_A.fingerprint]);
		const listed = await baseline(["list"]);

		expect(accepted.changed).toBe(1);
		expect(listed.baseline.findings.map((entry) => entry.fingerprint)).toEqual([FINDING_A.fingerprint]);
		expect(listed.baseline.fine).toEqual([]);
	});

	test("--all-current accepts every finding of the last run and the statements checked fine", async () => {
		record([FINDING_A], [FINDING_A.statement, FINE_STATEMENT]);

		const accepted = await baseline(["accept"], { "all-current": true });

		expect(accepted.baseline.findings.map((entry) => entry.fingerprint)).toEqual([FINDING_A.fingerprint]);
		expect(accepted.baseline.fine.map((entry) => entry.fingerprint)).toEqual([FINE_STATEMENT]);
		expect(accepted.changed).toBe(2);
	});

	test("accepting twice changes nothing", async () => {
		record([FINDING_A], [FINDING_A.statement]);
		await baseline(["accept", FINDING_A.fingerprint]);

		expect((await baseline(["accept", FINDING_A.fingerprint])).changed).toBe(0);
	});

	test("accept refuses a fingerprint the last run does not hold", async () => {
		record([FINDING_A], [FINDING_A.statement]);

		await expect(baseline(["accept", "f1:cccccccccccccccc"])).rejects.toThrow("not in the last recorded run");
	});

	test("prune removes a fixed finding and keeps the one that still reproduces", async () => {
		record([FINDING_A, FINDING_B], [FINDING_A.statement, FINDING_B.statement], 0);
		await baseline(["accept"], { "all-current": true });
		record([FINDING_B], [FINDING_A.statement, FINDING_B.statement], 1);

		const pruned = await baseline(["prune"]);

		expect(pruned.changed).toBe(1);
		expect(pruned.baseline.findings.map((entry) => entry.fingerprint)).toEqual([FINDING_B.fingerprint]);
		expect((await baseline(["list"])).baseline.findings).toHaveLength(1);
	});

	test("a security finding, measured on no statement, is recorded and accepted", async () => {
		record([SECURITY_FINDING], [], 0, "security");

		const accepted = await baseline(["accept"], { "all-current": true });

		expect(accepted.baseline.findings.map((entry) => entry.fingerprint)).toEqual([SECURITY_FINDING.fingerprint]);
		expect(readLedger(stateDir).warnings).toEqual([]);
	});

	test("prune after a security run judges the security findings only, after another run the others only", async () => {
		record([FINDING_A], [FINDING_A.statement, FINE_STATEMENT], 0);
		await baseline(["accept"], { "all-current": true });
		record([SECURITY_FINDING], [], 1, "security");
		await baseline(["accept"], { "all-current": true });

		expect((await baseline(["prune"])).changed).toBe(0);

		record([], [FINDING_A.statement, FINE_STATEMENT], 2);

		const measured = await baseline(["prune"]);

		expect(measured.baseline.findings.map((entry) => entry.fingerprint)).toEqual([SECURITY_FINDING.fingerprint]);

		record([], [], 3, "security");

		expect((await baseline(["prune"])).baseline.findings).toEqual([]);
	});

	test("accept needs a recorded run and says how to make one", async () => {
		await expect(baseline(["accept"], { "all-current": true })).rejects.toThrow("--record");
	});

	test("writes the baseline atomically: no temp file is left behind", async () => {
		record([FINDING_A], [FINDING_A.statement]);
		await baseline(["accept"], { "all-current": true });

		expect(readdirSync(stateDir).sort()).toEqual(["baseline.json", "runs.jsonl"]);
	});

	test("a corrupt baseline is a typed error, not a crash", async () => {
		mkdirSync(stateDir, { recursive: true });
		writeFileSync(join(stateDir, "baseline.json"), "{nope");

		await expect(baseline(["list"])).rejects.toThrow("baseline.json");
		expect(existsSync(join(stateDir, "baseline.json"))).toBe(true);
	});

	test("an unknown action is a usage error", async () => {
		await expect(baseline(["forget"])).rejects.toThrow("accept, list or prune");
	});
});
