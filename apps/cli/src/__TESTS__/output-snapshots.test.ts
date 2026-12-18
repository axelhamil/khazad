import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { containerUrl, FIXTURES, startContainers, stopContainers } from "@packages/test/helpers";
import type { Terminal } from "@packages/tui/terminal";
import { runCommand } from "../main.ts";
import { adviseIndexCommand, compareCommand, explainCommand } from "./commands.ts";

const TIMEOUT = 60_000;
const CONTAINERS_UP_TIMEOUT = 600_000;
const GOLDEN = join(import.meta.dir, "golden");
const SEED = join(GOLDEN, "seed-events.sql");
const QUERY_FILE = relative(FIXTURES, join(GOLDEN, "events-tenant.sql"));
const INDEX = "CREATE INDEX ON events (tenant_id, created_at)";
const COLOR_TTY: Terminal = { color: true, animate: true, motion: true, unicode: true, depth: "truecolor", width: 80 };
let url18 = "";

beforeAll(() => {
	startContainers();
	url18 = containerUrl(18) ?? "";
}, CONTAINERS_UP_TIMEOUT);

afterAll(() => {
	stopContainers();
}, CONTAINER_STOP_TIMEOUT);

function masked(text: string): string {
	return text
		.replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:PORT")
		.replace(/"uri": "file:\/\/[^"]*"/g, '"uri": "ROOT"')
		.replace(/PostgreSQL [^\n"]+/g, "PostgreSQL V")
		.replace(/"(version|versionNum)": ("[^"]*"|\d+)/g, '"$1": V')
		.replace(/"(\w*Ms|ms|timeChange|sharedRead)": -?[\d.e-]+/g, '"$1": T')
		.replace(/actual time=[\d.]+\.\.[\d.]+/g, "actual time=T")
		.replace(/(Time|time)[:=] ?[\d.]+( ms)?/g, "$1=T")
		.replace(/read=\d+/g, "read=R")
		.replace(/\bms=[\d.]+/g, "ms=T")
		.replace(/Memory: \d+kB/g, "Memory: M")
		.replace(/time [+-]?[\d.]+ %/g, "time D")
		.replace(/[+-]?[\d.]+ %/g, "D")
		.replace(/[\d.]+ m?s\b/g, "T")
		.replace(/\bnew\b/g, "D")
		.replace(/^(shared read|execution|planning|serialize|jit).*$/gm, "$1 T")
		.replace(/ {2,}/g, "  ")
		.replace(/ +$/gm, "");
}

function expectGolden(name: string, text: string): void {
	const path = join(GOLDEN, `${name}.golden`);
	const actual = masked(text);

	if (process.env.UPDATE_GOLDEN === "1" || !existsSync(path)) writeFileSync(path, actual);

	expect(actual).toBe(readFileSync(path, "utf8"));
}

async function printed(command: Command<Session>, args: string[], terminal?: Terminal): Promise<string> {
	return runCommand(command, ["--url", url18, "--setup", SEED, "--runs", "3", ...args], FIXTURES, terminal);
}

describe("goldens written before the terminal UI: --json and --sarif (on a color terminal too) and plain text unchanged", () => {
	test(
		"explain",
		async () => {
			expectGolden("explain.json", await printed(explainCommand, ["--file", QUERY_FILE, "--json"]));
			expectGolden("explain.json", await printed(explainCommand, ["--file", QUERY_FILE, "--json"], COLOR_TTY));
			expectGolden("explain.sarif", await printed(explainCommand, ["--file", QUERY_FILE, "--sarif"]));
			expectGolden("explain.sarif", await printed(explainCommand, ["--file", QUERY_FILE, "--sarif"], COLOR_TTY));
			expectGolden("explain.txt", await printed(explainCommand, ["--file", QUERY_FILE]));
		},
		TIMEOUT,
	);

	test(
		"compare",
		async () => {
			expectGolden("compare.json", await printed(compareCommand, ["--file", QUERY_FILE, "--index", INDEX, "--json"]));
			expectGolden(
				"compare.json",
				await printed(compareCommand, ["--file", QUERY_FILE, "--index", INDEX, "--json"], COLOR_TTY),
			);
			expectGolden("compare.txt", await printed(compareCommand, ["--file", QUERY_FILE, "--index", INDEX]));
		},
		TIMEOUT,
	);

	test(
		"advise-index",
		async () => {
			expectGolden("advise-index.txt", await printed(adviseIndexCommand, ["--file", QUERY_FILE]));
		},
		TIMEOUT,
	);
});
