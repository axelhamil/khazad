import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Analysis } from "@packages/contract/autopilot";
import { parseEnvelope, successEnvelope } from "@packages/contract/envelope";
import { outputSchemas } from "@packages/contract/outputs";
import type { VerifierVerdict } from "@packages/contract/verifier";
import { DatabaseError, UsageError } from "@packages/kit/errors";
import { writeJson } from "@packages/kit/files";
import { silentProgress } from "@packages/tui/progress";
import type { AgentHooks } from "../application/ports/agent-hooks.port.ts";
import type { StageCommand } from "../application/ports/khazad-commands.port.ts";
import { type AutopilotInput, type AutopilotPorts, runAutopilot } from "../services/autopilot.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "..", "..", "packages", "contract", "fixtures");
const SLOW = "SELECT id FROM orders WHERE status = $1";
const BROKEN = "SELECT id FROM missing_table WHERE id = $1";
const PROPOSAL: Analysis = {
	decision: "propose",
	reason: "status is filtered without index",
	indexes: ["CREATE INDEX ON orders (status)"],
};
const CONFIRMED: VerifierVerdict = { decision: "confirmed", reason: "every attack held" };

function fixtureResult(name: string): unknown {
	return parseEnvelope(JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"))).result;
}

function statementRow(query: string) {
	return {
		calls: 10,
		total_ms: 100,
		mean_ms: 10,
		max_ms: 20,
		rows_per_call: 1,
		shared_hit: 5,
		shared_read: 5,
		temp_blocks: 0,
		query,
	};
}

interface FakeCommands {
	run: AutopilotPorts["run"];
	calls: Map<StageCommand, number>;
	failing: Set<StageCommand>;
	args: Map<StageCommand, string[]>;
}

function fakeCommands(queries: string[]): FakeCommands {
	const calls = new Map<StageCommand, number>();
	const failing = new Set<StageCommand>();
	const args = new Map<StageCommand, string[]>();
	const results: Record<StageCommand, () => unknown> = {
		statements: () => ({ available: true, message: "", rows: queries.map(statementRow) }),
		investigate: () => fixtureResult("investigate-run"),
		"advise-index": () => fixtureResult("advise-index-run"),
		verify: () => fixtureResult("verify-run"),
		report: () => ({ format: "report", command: "verify", findings: 0, omitted: 0, markdown: "# khazad report: x\n" }),
	};

	const run: AutopilotPorts["run"] = async (name, given) => {
		calls.set(name, (calls.get(name) ?? 0) + 1);
		args.set(name, given);

		if (failing.has(name)) throw new UsageError(`${name} interrupted`);

		if (name === "investigate" && given.includes(BROKEN))
			throw new DatabaseError('relation "missing_table" does not exist');

		return results[name]();
	};

	return { run, calls, failing, args };
}

interface FakeAgents extends AgentHooks {
	analyses: number;
	verdicts: number;
}

function fakeAgents(): FakeAgents {
	const agents: FakeAgents = {
		analyses: 0,
		verdicts: 0,
		analysis: () => {
			agents.analyses += 1;

			return PROPOSAL;
		},
		verdict: () => {
			agents.verdicts += 1;

			return CONFIRMED;
		},
	};

	return agents;
}

let stateDir = "";
let recorded: string[] = [];
let announced: number[] = [];

beforeEach(() => {
	stateDir = mkdtempSync(join(tmpdir(), "khazad-autopilot-"));
	recorded = [];
	announced = [];
});

afterEach(() => {
	recorded = [];
});

function ports(commands: FakeCommands, agents: AgentHooks): AutopilotPorts {
	return {
		run: commands.run,
		agents,
		state: { recordVerdict: (_dir, statement, verdict) => recorded.push(`${statement} ${verdict}`) },
		announceWrites: async (count) => void announced.push(count),
	};
}

function input(resume: boolean): AutopilotInput {
	return {
		stateDir,
		top: 5,
		readsOnly: false,
		resume,
		now: new Date("2026-12-18T10:00:00.000Z"),
		measure: { schema: [], tenantColumns: ["tenant_id"] },
		progress: silentProgress,
	};
}

describe("autopilot resume", () => {
	test("interrupted after investigate, --resume skips statements and investigate and completes", async () => {
		const first = fakeCommands([SLOW]);
		const agents = fakeAgents();

		first.failing.add("advise-index");

		const interrupted = await runAutopilot(ports(first, agents), input(false));

		expect(interrupted.queries[0]?.failure?.stage).toBe("advise-index");
		expect(interrupted.queries[0]?.status).toBe("failed");
		expect(first.calls.get("statements")).toBe(1);
		expect(first.calls.get("investigate")).toBe(1);

		const second = fakeCommands([SLOW]);
		const resumed = await runAutopilot(ports(second, agents), input(true));

		expect(second.calls.get("statements")).toBeUndefined();
		expect(second.calls.get("investigate")).toBeUndefined();
		expect(second.calls.get("advise-index")).toBe(1);
		expect(second.calls.get("verify")).toBe(1);
		expect(resumed.stages).toContainEqual({ stage: "statements", ran: 0, skipped: 1 });
		expect(resumed.stages).toContainEqual({ stage: "investigate", ran: 0, skipped: 1 });
		expect(resumed.queries[0]).toMatchObject({ status: "verified", verdict: "confirmed" });
		expect(resumed.queries[0]?.failure).toBeUndefined();
		expect(resumed.report && existsSync(resumed.report)).toBe(true);
		expect(recorded).toEqual([`${resumed.queries[0]?.statement} confirmed`]);
	});

	test("a finished run resumed runs nothing and records nothing twice", async () => {
		const agents = fakeAgents();

		await runAutopilot(ports(fakeCommands([SLOW]), agents), input(false));

		const again = fakeCommands([SLOW]);
		const resumed = await runAutopilot(ports(again, agents), input(true));

		expect([...again.calls.keys()]).toEqual([]);
		expect(resumed.stages.every((stage) => stage.ran === 0)).toBe(true);
		expect(recorded).toHaveLength(1);
	});

	test("the engine stops at a missing agent file and names it, --resume goes on once written", async () => {
		const commands = fakeCommands([SLOW]);
		let analysis: Analysis | undefined;
		let verdict: VerifierVerdict | undefined;
		const agents: AgentHooks = { analysis: () => analysis, verdict: () => verdict };

		const waiting = await runAutopilot(ports(commands, agents), input(false));

		expect(waiting.pending).toEqual([
			{
				statement: waiting.queries[0]?.statement ?? "",
				hook: "analysis",
				file: expect.stringMatching(/analysis\.json$/),
			},
		]);
		expect(waiting.report).toBeUndefined();

		analysis = PROPOSAL;

		const verifying = await runAutopilot(ports(commands, agents), input(true));

		expect(verifying.pending[0]?.hook).toBe("verdict");
		expect(commands.args.get("verify")).toEqual([
			"-e",
			SLOW,
			"--index",
			"CREATE INDEX ON orders (status)",
			"--tenant-column",
			"tenant_id",
		]);

		verdict = { decision: "rejected", reason: "cold loses", counterexample: counterexample() };

		const done = await runAutopilot(ports(commands, agents), input(true));

		expect(done.queries[0]).toMatchObject({ status: "verified", verdict: "rejected" });
		expect(recorded).toEqual([`${done.queries[0]?.statement} rejected`]);
	});
});

describe("autopilot advise-index stage", () => {
	test("measures the candidates on the hot params and on every other scenario investigate found", async () => {
		const commands = fakeCommands([SLOW]);
		const dossier = fixtureResult("investigate-run");
		const skewed = {
			...(typeof dossier === "object" ? dossier : {}),
			statements: [
				{
					...outputSchemas.investigate.parse(dossier).statements[0],
					scenarios: [
						{ name: "hot", params: ["paris"], values: [] },
						{ name: "cold", params: ["lyon"], values: [] },
					],
				},
			],
		};
		const run: AutopilotPorts["run"] = (name, given) =>
			name === "investigate" ? commands.run(name, given).then(() => skewed) : commands.run(name, given);

		await runAutopilot({ ...ports(commands, fakeAgents()), run }, input(false));

		expect(commands.args.get("advise-index")).toEqual([
			"-e",
			SLOW,
			"--params",
			'["paris"]',
			"--also-params",
			'["lyon"]',
		]);
	});
});

describe("autopilot failures", () => {
	test("a failing query does not stop the others and is a typed failure in the report", async () => {
		const commands = fakeCommands([BROKEN, SLOW]);
		const result = await runAutopilot(ports(commands, fakeAgents()), input(false));
		const [broken, slow] = result.queries;

		expect(broken).toMatchObject({
			status: "failed",
			failure: { stage: "investigate", code: "database", message: 'relation "missing_table" does not exist' },
		});
		expect(slow).toMatchObject({ status: "verified", verdict: "confirmed" });

		const report = readFileSync(result.report ?? "", "utf8");

		expect(report).toContain("## Failures");
		expect(report).toContain(
			`${broken?.statement}: failed at investigate (database): relation "missing_table" does not exist`,
		);
		expect(report).toContain("verified: confirmed");
	});

	test("writes and row locks are picked by default, announced once and measured with --write; utility and catalog ones are not", async () => {
		const write = "UPDATE orders SET total = $1 WHERE id = $2";
		const lock = "SELECT id FROM orders WHERE id = $1 FOR UPDATE";
		const left = ["SELECT * FROM pg_class", "VACUUM orders", "CREATE INDEX ON orders (total)", "BEGIN"];
		const commands = fakeCommands([...left, SLOW, write, lock]);
		const result = await runAutopilot(ports(commands, fakeAgents()), input(false));
		const ofWrite = fakeCommands([write]);

		await runAutopilot(ports(ofWrite, fakeAgents()), { ...input(false), now: new Date("2026-12-18T11:00:00.000Z") });

		expect(result.queries.map(({ query }) => query)).toEqual([SLOW, write, lock]);
		expect(announced).toEqual([2, 1]);

		for (const stage of ["investigate", "advise-index", "verify"] as const)
			expect(ofWrite.args.get(stage)).toContain("--write");
	});

	test("--reads-only keeps reads without --write, and a resumed run keeps the choice", async () => {
		const commands = fakeCommands(["DELETE FROM orders WHERE id = $1", SLOW]);
		const first = await runAutopilot(ports(commands, fakeAgents()), { ...input(false), readsOnly: true });
		const resumed = await runAutopilot(ports(fakeCommands([]), fakeAgents()), input(true));

		expect(first.queries.map(({ query }) => query)).toEqual([SLOW]);
		expect(resumed.queries.map(({ query }) => query)).toEqual([SLOW]);
		expect(commands.args.get("verify")).not.toContain("--write");
		expect(announced).toEqual([]);
	});
});

describe("autopilot run started by khazad 0.1.1", () => {
	test("its run.json says nothing of writes: --resume keeps its queries, all reads", async () => {
		const write = "DELETE FROM orders WHERE id = $1";
		const statements = { available: true, message: "", rows: [write, SLOW].map(statementRow) };
		const run = join(stateDir, "autopilot", "2026-12-17T10-00-00-000Z");

		writeJson(join(run, "run.json"), { id: "2026-12-17T10-00-00-000Z", startedAt: "2026-12-17T10:00:00.000Z", top: 2 });
		writeJson(join(run, "statements.json"), successEnvelope("statements", statements, undefined));

		const result = await runAutopilot(ports(fakeCommands([]), fakeAgents()), input(true));

		expect(result.queries.map(({ query }) => query)).toEqual([SLOW]);
		expect(announced).toEqual([]);
	});
});

function counterexample() {
	return { scenario: "cold", params: ["pending"], check: "no_regression", evidence: "khazad verify ...: 44 -> 73848" };
}
