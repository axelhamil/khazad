import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { main, runCommand } from "../main.ts";
import { agentsCommand, installCommand } from "./commands.ts";

const dirs: string[] = [];

afterEach(async () => {
	await Bun.$`trash ${dirs.splice(0)}`.quiet().nothrow();
});

describe("khazad agents install (alias)", () => {
	test("installs without opening a database, even with a URL the guard would refuse", async () => {
		const dir = mkdtempSync(join(tmpdir(), "khazad-cli-agents-"));

		dirs.push(dir);

		const code = await main([
			"agents",
			"install",
			"--harness",
			"opencode",
			"--dir",
			dir,
			"--copy",
			"--url",
			"postgres://u@db.prod.example.com/app",
		]);

		expect(code).toBe(0);
		expect(existsSync(join(dir, "sql-optimizer.md"))).toBe(true);
	});

	test("prints no db line and no connection in its envelope: it never connects", async () => {
		const dir = mkdtempSync(join(tmpdir(), "khazad-cli-agents-"));
		const args = ["install", "--harness", "codex", "--dir", dir, "--copy"];

		dirs.push(dir);

		const text = await runCommand(agentsCommand, args, dir);
		const envelope = parseEnvelope(JSON.parse(await runCommand(agentsCommand, [...args, "--json"], dir)));

		expect(text).not.toContain("db:");
		expect(envelope.command).toBe("agents");
		expect(envelope.connection).toBeUndefined();
		expect(envelope.server).toBeUndefined();
	});

	test("an unknown harness is refused before anything is written", async () => {
		const dir = join(tmpdir(), `khazad-cli-agents-none-${process.pid}`);

		expect(await main(["agents", "install", "--harness", "cursor", "--dir", dir])).toBe(2);
		expect(existsSync(dir)).toBe(false);
	});
});

const COMMAND_FILES: Record<string, string[]> = {
	claude: ["khazad-audit.md", "khazad-autopilot.md", "khazad-pr.md", "khazad-security.md", "khazad-slow.md"],
	opencode: ["khazad-audit.md", "khazad-autopilot.md", "khazad-pr.md", "khazad-security.md", "khazad-slow.md"],
	codex: [
		"khazad-audit/SKILL.md",
		"khazad-autopilot/SKILL.md",
		"khazad-pr/SKILL.md",
		"khazad-security/SKILL.md",
		"khazad-slow/SKILL.md",
	],
};

describe("khazad install", () => {
	test.each(Object.entries(COMMAND_FILES))(
		"%s: the commands land in --commands-dir at the documented layout",
		async (harness, files) => {
			const agentsDir = mkdtempSync(join(tmpdir(), "khazad-cli-install-a-"));
			const commandsDir = mkdtempSync(join(tmpdir(), "khazad-cli-install-c-"));

			dirs.push(agentsDir, commandsDir);

			const code = await main([
				"install",
				"--harness",
				harness,
				"--dir",
				agentsDir,
				"--commands-dir",
				commandsDir,
				"--copy",
			]);

			expect(code).toBe(0);
			expect(files.every((file) => existsSync(join(commandsDir, file)))).toBe(true);
			expect(readdirSync(agentsDir)).toHaveLength(2);
		},
	);

	test("with --dir only, agents and commands share that directory", async () => {
		const dir = mkdtempSync(join(tmpdir(), "khazad-cli-install-"));

		dirs.push(dir);

		expect(await main(["install", "--harness", "claude", "--dir", dir, "--copy"])).toBe(0);
		expect(readdirSync(dir).sort()).toEqual([
			"khazad-audit.md",
			"khazad-autopilot.md",
			"khazad-pr.md",
			"khazad-security.md",
			"khazad-slow.md",
			"sql-optimizer.md",
			"sql-verifier.md",
		]);
	});

	test("the old agents install installs the commands too, and its envelope lists them", async () => {
		const dir = mkdtempSync(join(tmpdir(), "khazad-cli-install-"));
		const args = ["install", "--harness", "opencode", "--dir", dir, "--copy", "--json"];

		dirs.push(dir);

		const old = parseEnvelope(JSON.parse(await runCommand(agentsCommand, args, dir)));
		const renamed = parseEnvelope(JSON.parse(await runCommand(installCommand, args.slice(1), dir)));

		expect(old.command).toBe("agents");
		expect(renamed.command).toBe("install");
		expect(readdirSync(dir)).toContain("khazad-slow.md");
	});

	test("--model puts the OpenCode model in the agents only, as copies even from a checkout", async () => {
		const dir = mkdtempSync(join(tmpdir(), "khazad-cli-model-"));

		dirs.push(dir);

		const text = await runCommand(
			installCommand,
			["--harness", "opencode", "--dir", dir, "--model", "acme/big#high"],
			dir,
		);

		expect(text).toContain(`copied ${join(dir, "sql-verifier.md")}`);
		expect(readFileSync(join(dir, "sql-verifier.md"), "utf8")).toContain('\nmodel: "acme/big#high"\n');
		expect(readFileSync(join(dir, "khazad-slow.md"), "utf8")).not.toContain("\nmodel:");
	});

	test.each([
		["claude", "acme/big"],
		["opencode", "big"],
	])("--model is refused for %s with %s before anything is written", async (harness, model) => {
		const dir = join(tmpdir(), `khazad-cli-model-none-${process.pid}`);

		expect(await main(["install", "--harness", harness, "--dir", dir, "--model", model])).toBe(2);
		expect(existsSync(dir)).toBe(false);
	});

	test("--uninstall removes what an install wrote and keeps the user's own files", async () => {
		const dir = mkdtempSync(join(tmpdir(), "khazad-cli-uninstall-"));
		const args = ["install", "--harness", "opencode", "--dir", dir, "--copy"];

		dirs.push(dir);
		await runCommand(installCommand, args.slice(1), dir);
		writeFileSync(join(dir, "mine.md"), "mine\n");

		const text = await runCommand(installCommand, [...args.slice(1), "--uninstall"], dir);

		expect(text).toContain(`removed ${join(dir, "sql-optimizer.md")}`);
		expect(text).toContain(`removed ${join(dir, "khazad-slow.md")}`);
		expect(readdirSync(dir)).toEqual(["mine.md"]);
	});

	test("a run without a harness is a usage error and writes nothing", async () => {
		const dir = join(tmpdir(), `khazad-cli-install-none-${process.pid}`);

		expect(await main(["install", "--dir", dir])).toBe(2);
		expect(existsSync(dir)).toBe(false);
	});
});
