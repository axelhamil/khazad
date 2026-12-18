import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { containerUrl, FIXTURES, startContainers, stopContainers } from "@packages/test/helpers";
import { CONTROL, stripAnsi } from "@packages/tui/ansi";
import type { Environment } from "@packages/tui/terminal";
import { main } from "../main.ts";

const TIMEOUT = 60_000;
const CONTAINERS_UP_TIMEOUT = 600_000;
const SEED = join(import.meta.dir, "golden", "seed-events.sql");
const QUERY = "SELECT id FROM events WHERE tenant_id = 8 ORDER BY created_at DESC LIMIT 20";
const INDEX = "CREATE INDEX ON events (tenant_id, created_at)";
const ESC = String.fromCharCode(27);
const TERMINAL_ENV: Environment = { LANG: "en_US.UTF-8", TERM: "xterm-256color" };
let url18 = "";

beforeAll(() => {
	startContainers();
	url18 = containerUrl(18) ?? "";
}, CONTAINERS_UP_TIMEOUT);

afterAll(() => {
	stopContainers();
}, CONTAINER_STOP_TIMEOUT);

interface Captured {
	code: number;
	stdout: string;
	stderr: string;
}

async function khazad(args: string[], tty: boolean, env: Environment = TERMINAL_ENV): Promise<Captured> {
	const stdout: string[] = [];
	const stderr: string[] = [];
	const stream = (sink: string[]) => ({ isTTY: tty, columns: 80, write: (text: string) => sink.push(text) });
	const code = await main(args, FIXTURES, {
		stdout: stream(stdout),
		stderr: stream(stderr),
		env,
	});

	return { code, stdout: stdout.join(""), stderr: stderr.join("") };
}

function compare(extra: string[] = []): string[] {
	return ["compare", "--url", url18, "--setup", SEED, "--runs", "2", "-e", QUERY, "--index", INDEX, ...extra];
}

describe("terminal UI", () => {
	test(
		"on a color terminal: styled tables and a KEEP badge on stdout, live progress on stderr only, erased",
		async () => {
			const run = await khazad(compare(), true);
			const text = stripAnsi(run.stdout);

			expect(run.code).toBe(0);
			expect(run.stdout).toMatch(new RegExp(`${ESC}\\[1;38;5;\\d+;48;5;\\d+m KEEP ${ESC}\\[0m`));
			expect(text).toContain("\nBefore / after\n");
			expect(text).toMatch(/buffers\s+before\s+█+/);
			expect(stripAnsi(run.stdout)).not.toContain("▪");
			expect(stripAnsi(run.stderr)).toContain("candidate");
			expect(run.stderr.endsWith(`${CONTROL.clearLine}${CONTROL.showCursor}`)).toBe(true);
		},
		TIMEOUT,
	);

	test(
		"piped, NO_COLOR or TERM=dumb: no escape sequence anywhere, no progress",
		async () => {
			const runs = await Promise.all([
				khazad(compare(), false),
				khazad(compare(), true, { ...TERMINAL_ENV, NO_COLOR: "1" }),
				khazad(compare(), true, { ...TERMINAL_ENV, TERM: "dumb" }),
			]);

			for (const run of runs) {
				expect(run.code).toBe(0);
				expect(run.stdout).not.toContain(ESC);
				expect(run.stdout).toContain("## Verdict\nKEEP: ");
				expect(run.stderr).toBe("");
			}
		},
		TIMEOUT,
	);

	test(
		"--json on a color terminal: one envelope, no escape sequence, no progress",
		async () => {
			const run = await khazad(compare(["--json"]), true);

			expect(run.stdout).not.toContain(ESC);
			expect(parseEnvelope(JSON.parse(run.stdout)).command).toBe("compare");
			expect(run.stderr).toBe("");
		},
		TIMEOUT,
	);

	test(
		"a failing setup leaves no residue: the progress line is erased before the error, nothing on stdout",
		async () => {
			const run = await khazad(
				["explain", "--url", url18, "--setup", "setup-missing-table.sql", "-e", "SELECT 1"],
				true,
			);
			const message = 'khazad explain: --setup setup-missing-table.sql: relation "khazad_missing_table" does not exist';

			expect(run.code).toBe(4);
			expect(run.stdout).toBe("");
			expect(stripAnsi(run.stderr)).toContain("setup");
			expect(run.stderr).toContain(`${CONTROL.clearLine}${CONTROL.showCursor}${message}`);
			expect(run.stderr.split(CONTROL.showCursor).at(-1)).toStartWith(message);
		},
		TIMEOUT,
	);
});
