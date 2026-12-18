import { afterAll, beforeAll, describe, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { commitSql, containerUrl, FIXTURES, startContainers, stopContainers } from "@packages/test/helpers";
import type { Terminal } from "@packages/tui/terminal";
import { runCommand } from "../main.ts";
import {
	adviseIndexCommand,
	auditCommand,
	baselineCommand,
	compareCommand,
	diffCommand,
	explainCommand,
	investigateCommand,
	securityCommand,
	seedCommand,
	verifyCommand,
} from "./commands.ts";
import { expectGolden, GOLDEN_DIR } from "./golden.ts";

const TIMEOUT = 60_000;
const CONTAINERS_UP_TIMEOUT = 600_000;
const SEED = join(GOLDEN_DIR, "seed-events.sql");
const QUERY_FILE = relative(FIXTURES, join(GOLDEN_DIR, "events-tenant.sql"));
const INDEX = "CREATE INDEX ON events (tenant_id, created_at)";
const AUDITED_INDEXES =
	"CREATE INDEX events_tenant_idx ON events (tenant_id); CREATE INDEX events_tenant_copy_idx ON events (tenant_id);";
const COLOR_TTY: Terminal = { color: true, animate: true, motion: true, unicode: true, depth: "truecolor", width: 80 };
let url18 = "";
let committedUrl = "";
let stateDir = "";

beforeAll(async () => {
	startContainers();
	url18 = containerUrl(18) ?? "";
	committedUrl = url18.replace(/\/khazad_test$/, "/goldens");
	stateDir = mkdtempSync(join(tmpdir(), "khazad-golden-"));
	mkdirSync(join(stateDir, ".git"));
	await commitSql(url18, "CREATE DATABASE goldens");
	await commitSql(committedUrl, `${readFileSync(SEED, "utf8")}\n${AUDITED_INDEXES}`);
}, CONTAINERS_UP_TIMEOUT);

afterAll(() => {
	stopContainers();
	rmSync(stateDir, { recursive: true, force: true });
}, CONTAINER_STOP_TIMEOUT);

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

async function printedBoth(name: string, command: Command<Session>, args: string[]): Promise<void> {
	expectGolden(`${name}.json`, await printed(command, [...args, "--json"]));
	expectGolden(`${name}.txt`, await printed(command, args));
}

async function committedBoth(name: string, command: Command<Session>, args: string[]): Promise<void> {
	const run = (extra: string[]) => runCommand(command, ["--url", committedUrl, ...args, ...extra], FIXTURES);

	expectGolden(`${name}.json`, await run(["--json"]));
	expectGolden(`${name}.txt`, await run([]));
}

async function recordedRunIds(): Promise<string[]> {
	const record = () =>
		runCommand(
			explainCommand,
			["--url", url18, "--setup", SEED, "--runs", "2", "--file", join(GOLDEN_DIR, "events-tenant.sql"), "--record"],
			stateDir,
		);

	await record();
	await record();

	const ledger = readFileSync(join(stateDir, ".khazad", "runs.jsonl"), "utf8")
		.trim()
		.split("\n");

	return ledger.map((line) => String(JSON.parse(line).id));
}

function withRunIds(text: string, ids: string[]): string {
	return ids
		.reduce((masked, id, index) => masked.replaceAll(id, `RUN${index + 1}`), text)
		.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "DATE");
}

describe("goldens of the measured commands: --json and plain text", () => {
	test(
		"investigate",
		async () => {
			await printedBoth("investigate", investigateCommand, ["--file", QUERY_FILE]);
		},
		TIMEOUT,
	);

	test(
		"verify",
		async () => {
			await printedBoth("verify", verifyCommand, ["--file", QUERY_FILE, "--index", INDEX]);
		},
		TIMEOUT,
	);

	test(
		"audit, on the golden seed committed to its own database",
		async () => {
			await committedBoth("audit", auditCommand, []);
		},
		TIMEOUT,
	);

	test(
		"security, code and catalog",
		async () => {
			await committedBoth("security", securityCommand, ["--repo", "eval/drizzle-app"]);
		},
		TIMEOUT,
	);

	test(
		"seed --from-stats current",
		async () => {
			await committedBoth("seed", seedCommand, ["--from-stats", "current", "events", "--seed", "1"]);
		},
		TIMEOUT,
	);

	test(
		"baseline list and diff between two recorded runs",
		async () => {
			const ids = await recordedRunIds();
			const [from = "", to = ""] = ids;
			const state = (command: Command<Session>, args: string[]) => runCommand(command, args, stateDir);

			await state(baselineCommand, ["accept", "--all-current"]);
			expectGolden("baseline-list.json", withRunIds(await state(baselineCommand, ["list", "--json"]), ids));
			expectGolden("baseline-list.txt", withRunIds(await state(baselineCommand, ["list"]), ids));
			expectGolden("diff.json", withRunIds(await state(diffCommand, [from, to, "--json"]), ids));
			expectGolden("diff.txt", withRunIds(await state(diffCommand, [from, to]), ids));
		},
		TIMEOUT,
	);
});
