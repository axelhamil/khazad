import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "bun";

const SCRIPT = resolve(import.meta.dir, "..", "..", "scripts", "install.sh");
const SHELL_ONLY_PATH = "/usr/bin:/bin";

let work = "";
let log = "";

function stubBun(version: string): string {
	const dir = mkdtempSync(join(work, "bun-"));
	const bin = join(dir, "global-bin");
	mkdirSync(bin);
	writeFileSync(join(bin, "khazad"), `#!/bin/sh\necho "khazad $*" >> "${log}"\n`);
	chmodSync(join(bin, "khazad"), 0o755);
	writeFileSync(
		join(dir, "bun"),
		[
			"#!/bin/sh",
			`case "$1" in`,
			`  --version) echo "${version}" ;;`,
			`  add) echo "bun $*" >> "${log}" ;;`,
			`  pm) echo "${bin}" ;;`,
			"esac",
			"",
		].join("\n"),
	);
	chmodSync(join(dir, "bun"), 0o755);

	return dir;
}

function runScript(path: string, args: string[] = [], env: Record<string, string> = {}) {
	return spawnSync(["sh", SCRIPT, ...args], { env: { PATH: path, ...env }, cwd: work });
}

beforeAll(() => {
	work = mkdtempSync(join(tmpdir(), "khazad-install-script-"));
	log = join(work, "calls.log");
});

afterAll(() => {
	rmSync(work, { recursive: true, force: true });
});

describe("scripts/install.sh", () => {
	test("installs the latest package globally, then runs khazad install with the given arguments", () => {
		writeFileSync(log, "");
		const result = runScript(`${stubBun("1.4.4")}:${SHELL_ONLY_PATH}`, ["--harness", "claude"]);

		expect(result.exitCode).toBe(0);
		expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
			"bun add --global khazad@latest",
			"khazad install --harness claude",
		]);
	});

	test("KHAZAD_VERSION pins the installed version", () => {
		writeFileSync(log, "");
		const result = runScript(`${stubBun("1.5.0")}:${SHELL_ONLY_PATH}`, [], { KHAZAD_VERSION: "0.1.0" });

		expect(result.exitCode).toBe(0);
		expect(readFileSync(log, "utf8")).toContain("bun add --global khazad@0.1.0");
	});

	test("stops before installing anything when Bun is missing", () => {
		writeFileSync(log, "");
		const result = runScript(SHELL_ONLY_PATH);

		expect(result.exitCode).toBe(1);
		expect(result.stderr.toString()).toContain("Bun 1.4.4 or later is required");
		expect(readFileSync(log, "utf8")).toBe("");
	});

	test("stops before installing anything when Bun is older than 1.4.4", () => {
		writeFileSync(log, "");
		const result = runScript(`${stubBun("1.3.9")}:${SHELL_ONLY_PATH}`);

		expect(result.exitCode).toBe(1);
		expect(result.stderr.toString()).toContain("Bun 1.3.9 is too old");
		expect(readFileSync(log, "utf8")).toBe("");
	});
});
