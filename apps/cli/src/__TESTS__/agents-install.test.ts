import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { main, runCommand } from "../main.ts";
import { agentsCommand } from "./commands.ts";

const dirs: string[] = [];

afterEach(async () => {
	await Bun.$`trash ${dirs.splice(0)}`.quiet().nothrow();
});

describe("khazad agents install", () => {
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
