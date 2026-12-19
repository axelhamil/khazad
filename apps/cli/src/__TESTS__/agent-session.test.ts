import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OptionSpec } from "@packages/kit/command";
import { AGENT_COMMANDS } from "../agent-session.ts";
import { COMMANDS } from "../cli.container.ts";
import { GLOBAL_OPTIONS, main } from "../main.ts";

const REMOTE = "postgres://u:p@db.example.com:5432/app";
const LOCAL = "postgres://u:p@127.0.0.1:1/other";
const NO_DATABASE = ["rules"];
const LOOP: Record<string, string[]> = {
	probe: [],
	stats: ["columns"],
	rules: [],
	explain: ["sql", "params", "runs", "full", "generic", "write"],
	investigate: ["sql", "params", "runs", "full", "write"],
	"advise-index": ["sql", "params", "runs", "full", "write", "also-params", "max-columns", "top"],
	compare: ["sql", "params", "runs", "full", "generic", "write", "after-file", "index", "check-results"],
	verify: ["sql", "params", "runs", "write", "after-file", "index", "tenant-column"],
};
const OUTPUT = ["json", "timeout", "lock-timeout"];
const VALUES: Record<string, string> = {
	sql: "SELECT 1",
	params: "[1]",
	"also-params": "[2]",
	index: "CREATE INDEX ON t (a)",
	"after-file": "rewrite.sql",
	timeout: "5s",
	"lock-timeout": "1s",
};

let project = "";

beforeAll(() => {
	project = mkdtempSync(join(tmpdir(), "khazad-agent-session-"));
	mkdirSync(join(project, ".git"));
	writeFileSync(join(project, "rewrite.sql"), "SELECT 2");
	writeFileSync(join(project, ".env"), `DATABASE_URL=${LOCAL}\n`);
	writeFileSync(
		join(project, "khazad.config.ts"),
		`export default { schemaVersion: 1, database: { url: "${LOCAL}" }, state: { record: true } };\n`,
	);
});

afterAll(() => {
	rmSync(project, { recursive: true, force: true });
});

const AGENT = { KHAZAD_AUTOPILOT_AGENT: "claude", KHAZAD_AUTOPILOT_URL: REMOTE, KHAZAD_AUTOPILOT_WRITE: "1" };

async function asAgent(args: string[], env: Record<string, string | undefined> = {}) {
	const printed = { stdout: "", stderr: "" };
	const stream = (name: keyof typeof printed) => ({
		write: (text: string) => {
			printed[name] += text;
		},
	});
	const code = await main(args, project, {
		stdout: stream("stdout"),
		stderr: stream("stderr"),
		env: { ...AGENT, ...env },
	});

	return { code, ...printed };
}

function given(spec: OptionSpec, option: string): string[] {
	return spec[option]?.type === "boolean" ? [`--${option}`] : [`--${option}`, VALUES[option] ?? "1"];
}

function minimal(command: string): string[] {
	if (command === "rules") return ["rules", "deep_offset"];

	if (["probe", "stats"].includes(command)) return [command, ...(command === "stats" ? ["t"] : [])];

	const index = ["compare", "verify"].includes(command) ? ["--index", "CREATE INDEX ON t (a)"] : [];

	return [command, "-e", "SELECT 1", ...index];
}

const EVERY = COMMANDS.flatMap(({ name, options }) =>
	Object.keys({ ...GLOBAL_OPTIONS, ...options })
		.filter((option) => option !== "help")
		.map((option) => ({ name, option, spec: { ...GLOBAL_OPTIONS, ...options } })),
);
const NEEDED = EVERY.filter(({ name, option }) => [...(LOOP[name] ?? []), ...OUTPUT].includes(option) && LOOP[name]);
const OTHER = EVERY.filter((one) => LOOP[one.name] && !NEEDED.includes(one));

describe("khazad inside an agent of the autopilot", () => {
	test.each([...AGENT_COMMANDS])("the allow list of %s names only options the command has", (name, allowed) => {
		const command = COMMANDS.find((one) => one.name === name);
		const unknown = allowed.filter((option) => !(option in { ...GLOBAL_OPTIONS, ...command?.options }));

		expect(command).toBeDefined();
		expect(unknown).toEqual([]);
	});

	test.each(COMMANDS.map(({ name }) => name).filter((name) => !LOOP[name]))(
		"%s is refused, whatever it is given, and the agent is told what it may run",
		async (name) => {
			const bare = await asAgent([name]);
			const behindDashes = await asAgent([name, "--", "x"]);

			for (const run of [bare, behindDashes]) {
				expect(run.code).toBe(2);
				expect(run.stderr).toContain("runs only probe, stats, rules, explain");
			}
		},
	);

	test.each(OTHER.map((one) => [one.name, one.option, one.spec] as const))(
		"%s --%s is refused before any connection",
		async (name, option, spec) => {
			const run = await asAgent([...minimal(name), ...given(spec, option)]);

			expect(run.code).toBe(2);
			expect(run.stderr).toContain(`cannot pass --${option} to ${name}: `);
		},
	);

	test.each(NEEDED.map((one) => [one.name, one.option, one.spec] as const))(
		"%s --%s runs, on the database of the autopilot only",
		async (name, option, spec) => {
			const run = await asAgent([...minimal(name), ...given(spec, option)]);

			expect(run.code).toBe(NO_DATABASE.includes(name) ? 0 : 3);

			if (!NO_DATABASE.includes(name)) expect(run.stderr).toContain("db.example.com");
		},
	);

	test("no argument form reaches another database", async () => {
		const forms = [
			["--url", LOCAL],
			[`--url=${LOCAL}`],
			["--url", LOCAL, "--"],
			["--url", REMOTE],
			["--config", "khazad.config.ts"],
		];

		for (const form of forms) expect((await asAgent(["probe", ...form])).code).toBe(2);

		const positional = await asAgent(["stats", "t", "--", "--url", LOCAL]);

		expect(positional).toMatchObject({ code: 3, stderr: expect.stringContaining("db.example.com") });
	});

	test("a session without its database is refused, never run on the project's", async () => {
		for (const url of [undefined, ""]) {
			const run = await asAgent(["probe"], { KHAZAD_AUTOPILOT_URL: url });

			expect(run.code).toBe(2);
			expect(run.stderr).toContain("KHAZAD_AUTOPILOT_URL");
		}
	});

	test("--write is refused when the statement given to the agent only reads", async () => {
		for (const writes of ["0", "", undefined]) {
			const run = await asAgent(["explain", "-e", "DELETE FROM t", "--write"], { KHAZAD_AUTOPILOT_WRITE: writes });

			expect(run.code).toBe(2);
			expect(run.stderr).toContain("only reads, measure it without --write");
		}
	});

	test("help stays readable and nothing is written in the project", async () => {
		expect((await asAgent(["explain", "--help"])).code).toBe(0);
		expect((await asAgent(["--help"])).code).toBe(0);
		expect(existsSync(join(project, ".khazad"))).toBe(false);
	});
});
