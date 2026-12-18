import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommandResult, outputSchemas } from "@packages/contract/outputs";
import { LEDGER_FILE, parseLedgerLine } from "@packages/contract/state";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { commitSql, databaseContent, FIXTURES } from "@packages/test/helpers";
import { startPgContainer } from "@packages/test/pg-server";
import { SQL } from "bun";
import { autopilotCommand, investigateCommand, statementsCommand } from "./commands.ts";
import { runJson } from "./run-json.ts";

const TIMEOUT = 180_000;
const CONTAINER_TIMEOUT = 300_000;
const DRIZZLE_APP = join(FIXTURES, "drizzle-app");
const APP_QUERIES = [
	"SELECT id, email FROM users WHERE city = 'lyon'",
	"SELECT id, email FROM users WHERE city = 'paris' LIMIT 5",
	"SELECT count(*) FROM users WHERE score = 42",
];

const DATABASE = "khazad";
const EXIT_ATTEMPTS = 50;

let server: ReturnType<typeof startPgContainer> | undefined;
let url = "";

beforeAll(async () => {
	server = startPgContainer("khazad-autopilot", 18);
	url = server.url;
	await commitSql(url, readFileSync(join(FIXTURES, "seed-users.sql"), "utf8"));
	await commitSql(url, "ALTER SYSTEM SET autovacuum = off");
	await commitSql(url, "ALTER SYSTEM SET max_parallel_workers_per_gather = 0");
	await commitSql(url, "ALTER SYSTEM SET max_parallel_maintenance_workers = 0");
	await commitSql(url, "SELECT pg_reload_conf()");
	await commitSql(observerUrl(), "CREATE EXTENSION pg_stat_statements");
	await commitSql(url, "CREATE EXTENSION pg_stat_statements; SELECT pg_stat_statements_reset()");

	for (const query of APP_QUERIES) for (let call = 0; call < 3; call++) await commitSql(url, query);
}, CONTAINER_TIMEOUT);

function observerUrl(): string {
	return url.replace(`/${DATABASE}`, "/postgres");
}

afterAll(() => {
	server?.stop();
}, CONTAINER_STOP_TIMEOUT);

interface Commits {
	xactCommit: number;
	sessions: number;
	resets: number;
	xid: bigint;
}

/**
 * What pg_stat_database counted for the test database and which xid comes next, read from the `postgres`
 * database so the observer's own transactions are not counted, once every backend of the test database has
 * exited (a backend flushes its counters on exit). Outside its transactions khazad runs only `DEALLOCATE ALL`
 * (a session reset, no xid, counted by pg_stat_statements) and the start of each session is one more
 * transaction; autovacuum, parallel query and parallel index build workers, which PostgreSQL counts as commits
 * too, are off.
 */
async function commits(observer: SQL): Promise<Commits> {
	await waitForExit(observer);

	const [row] = await observer.unsafe(
		`SELECT d.xact_commit::text AS commits, d.sessions::text AS sessions, pg_current_xact_id()::text AS xid,
			(SELECT coalesce(sum(calls), 0)::text FROM pg_stat_statements s WHERE s.dbid = d.datid AND s.query LIKE 'DEALLOCATE ALL%') AS resets
		 FROM pg_stat_database d WHERE d.datname = $1`,
		[DATABASE],
	);

	return {
		xactCommit: Number(row.commits),
		sessions: Number(row.sessions),
		resets: Number(row.resets),
		xid: BigInt(row.xid),
	};
}

async function waitForExit(observer: SQL): Promise<void> {
	for (let attempt = 0; attempt < EXIT_ATTEMPTS; attempt++) {
		const [row] = await observer.unsafe(
			"SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND backend_type = 'client backend'",
			[DATABASE],
		);

		if (row.n === 0) return;

		await Bun.sleep(100);
	}

	throw new Error(`backends of ${DATABASE} still connected`);
}

async function committedXids(client: SQL, from: bigint, to: bigint): Promise<number> {
	const [row] = await client.unsafe(
		`SELECT count(*)::int AS n FROM generate_series(${from + 1n}, ${to - 1n}) x WHERE pg_xact_status(x::text::xid8) = 'committed'`,
	);

	return row.n;
}

async function autopilot(args: string[], target = url): Promise<CommandResult<"autopilot">> {
	return outputSchemas.autopilot.parse(await runJson(autopilotCommand, ["--url", target, ...args]));
}

function ledgerVerdicts(stateDir: string): string[][] {
	return readFileSync(join(stateDir, LEDGER_FILE), "utf8")
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => {
			const parsed = parseLedgerLine(line);

			return parsed.ok ? parsed.value.verdicts : [];
		});
}

function writeProposals(result: CommandResult<"autopilot">): void {
	for (const { file, statement } of result.pending) {
		const query = result.queries.find((candidate) => candidate.statement === statement);
		const advice = outputSchemas["advise-index"].parse(
			JSON.parse(readFileSync(join(query?.dir ?? "", "advise-index.json"), "utf8")).result,
		);
		const ddl = advice.winner?.ddl ?? advice.tried[0]?.ddl;
		const analysis = ddl
			? { decision: "propose", reason: "the advisor's best candidate", indexes: [ddl] }
			: { decision: "no_fix", reason: advice.reason ?? "no candidate" };

		writeFileSync(file, JSON.stringify(analysis));
	}
}

function writeVerdicts(result: CommandResult<"autopilot">): void {
	for (const { file, statement } of result.pending) {
		const query = result.queries.find((candidate) => candidate.statement === statement);
		const verify = outputSchemas.verify.parse(
			JSON.parse(readFileSync(join(query?.dir ?? "", "verify.json"), "utf8")).result,
		);
		const failed = verify.checks.find((check) => check.status === "fail");
		const verdict =
			verify.verdict.decision === "keep"
				? { decision: "confirmed", reason: "every attack held" }
				: {
						decision: "rejected",
						reason: verify.verdict.reason,
						counterexample: {
							scenario: failed?.scenario ?? "given",
							params: [],
							check: failed?.check ?? "no_regression",
							evidence: "khazad verify, the run of verify.json",
						},
					};

		writeFileSync(file, JSON.stringify(verdict));
	}
}

describe("statements after khazad ran on the database", () => {
	test(
		"lists the application's statements, never the ones khazad sent itself",
		async () => {
			await runJson(investigateCommand, [
				"--url",
				url,
				"-e",
				"SELECT id, email FROM users WHERE city = $1",
				"--runs",
				"1",
			]);

			const listed = outputSchemas.statements.parse(
				await runJson(statementsCommand, ["--url", url, "--limit", "100", "--order", "calls"]),
			);
			const queries = listed.rows.map((row) => row.query ?? "");

			expect(queries).toContain("SELECT id, email FROM users WHERE city = $1");
			expect(queries.filter((query) => /khazad|current_setting|quote_literal|setseed/i.test(query))).toEqual([]);
		},
		TIMEOUT,
	);
});

describe("autopilot on the drizzle-app database", () => {
	test(
		"three invocations reach the report, every verdict is the verifier's and nothing is committed",
		async () => {
			const stateDir = mkdtempSync(join(tmpdir(), "khazad-autopilot-e2e-"));
			const observer = new SQL({ url: observerUrl(), max: 1 });
			const before = await commits(observer);
			const common = ["--state-dir", stateDir, "--repo", DRIZZLE_APP, "--runs", "1", "--agent", "none"];

			const first = await autopilot(["--top", "2", ...common]);

			expect(first.queries).toHaveLength(2);
			expect(first.pending.every((hook) => hook.hook === "analysis")).toBe(true);
			expect(first.report).toBeUndefined();
			writeProposals(first);

			const second = await autopilot(["--resume", ...common]);

			expect(second.stages).toContainEqual({ stage: "statements", ran: 0, skipped: 1 });
			expect(second.stages).toContainEqual({ stage: "investigate", ran: 0, skipped: 2 });
			writeVerdicts(second);

			const third = await autopilot(["--resume", ...common]);
			const after = await commits(observer);

			expect(third.pending).toEqual([]);
			expect(third.queries.map((query) => query.status)).toEqual(["verified", "verified"]);
			expect(third.report && existsSync(third.report)).toBe(true);
			expect(readFileSync(third.report ?? "", "utf8")).toContain("# khazad report: investigate");
			expect(ledgerVerdicts(stateDir)).toEqual(
				third.queries.filter((query) => query.verdict).map((query) => [query.verdict ?? ""]),
			);
			expect(await committedXids(observer, before.xid, after.xid)).toBe(0);
			expect(after.resets - before.resets).toBeGreaterThan(0);
			expect(after.xactCommit - before.xactCommit).toBe(
				after.sessions - before.sessions + after.resets - before.resets,
			);
			await observer.close();
		},
		TIMEOUT,
	);
});

const APP_WRITES = ["UPDATE orders SET note = 'called' WHERE customer_id = 7", "DELETE FROM customers WHERE id = 4900"];

async function databaseOfWrites(): Promise<string> {
	const target = url.replace(`/${DATABASE}`, "/khazad_writes");

	await commitSql(observerUrl(), "CREATE DATABASE khazad_writes");
	await commitSql(target, readFileSync(join(FIXTURES, "seed-writes.sql"), "utf8"));
	await commitSql(target, "CREATE EXTENSION pg_stat_statements");
	await commitSql(
		target,
		"SELECT pg_stat_statements_reset(0, (SELECT oid FROM pg_database WHERE datname = current_database()))",
	);

	for (const write of APP_WRITES) await commitSql(target, write);

	return target;
}

describe("autopilot on statements that write", () => {
	test(
		"a slow UPDATE and a DELETE on a parent reach the report with their verdict, and no table changes",
		async () => {
			const target = await databaseOfWrites();
			const before = await databaseContent(target);
			const stateDir = mkdtempSync(join(tmpdir(), "khazad-autopilot-writes-"));
			const common = ["--state-dir", stateDir, "--runs", "2", "--agent", "none"];
			const listed = outputSchemas.statements.parse(await runJson(statementsCommand, ["--url", target]));

			expect(listed.rows.map((row) => row.query)).toEqual(
				expect.arrayContaining([
					"UPDATE orders SET note = $1 WHERE customer_id = $2",
					"DELETE FROM customers WHERE id = $1",
				]),
			);

			const first = await autopilot(["--top", "2", ...common], target);

			writeProposals(first);
			writeVerdicts(await autopilot(["--resume", ...common], target));

			const last = await autopilot(["--resume", ...common], target);
			const report = readFileSync(last.report ?? "", "utf8");

			expect(last.queries.map(({ status, verdict }) => [status, verdict])).toEqual([
				["verified", "confirmed"],
				["verified", "confirmed"],
			]);
			expect(report).toContain("UPDATE orders SET note");
			expect(report).toContain("fk_without_index");
			expect(await databaseContent(target)).toEqual(before);
		},
		TIMEOUT,
	);
});

function fakeClaude(root: string): string {
	const bin = join(root, "bin");
	const answer = (json: object) =>
		JSON.stringify({
			is_error: false,
			result: `\`\`\`json\n${JSON.stringify(json)}\n\`\`\``,
			total_cost_usd: 0.01,
			modelUsage: { "claude-sonnet-5-5": { inputTokens: 10, outputTokens: 5 } },
		});
	const proposal = answer({
		decision: "propose",
		reason: "city is filtered",
		indexes: ["CREATE INDEX ON users (city)"],
	});
	const confirmed = answer({ decision: "confirmed", reason: "every attack held" });

	mkdirSync(bin, { recursive: true });
	writeFileSync(
		join(bin, "claude"),
		[
			"#!/bin/sh",
			`khazad probe --json > "${root}/probe.json"`,
			`khazad probe --url postgres://localhost/postgres > /dev/null 2> "${root}/refused.txt"`,
			`khazad compare -e 'SELECT count(*) FROM users' --after-file /dev/stdin --runs 1 --json > "${root}/compare.json" <<'EOF'`,
			"SELECT count(id) FROM users WHERE 2 > 1",
			"EOF",
			'case "$*" in',
			`  *"--agent sql-verifier"*) printf '%s' '${confirmed}' ;;`,
			`  *) printf '%s' '${proposal}' ;;`,
			"esac",
			"",
		].join("\n"),
	);
	chmodSync(join(bin, "claude"), 0o755);

	for (const agent of ["sql-optimizer", "sql-verifier"]) {
		mkdirSync(join(root, "home", ".claude", "agents"), { recursive: true });
		writeFileSync(
			join(root, "home", ".claude", "agents", `${agent}.md`),
			`---\nname: ${agent}\n---\nYou are ${agent}.\n`,
		);
	}

	return bin;
}

describe("autopilot driving an agent CLI", () => {
	test(
		"one invocation asks claude at each hook and reaches the report, nothing committed",
		async () => {
			const root = mkdtempSync(join(tmpdir(), "khazad-autopilot-agent-"));
			const stateDir = join(root, "state");
			const saved = { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: process.env.DATABASE_URL };
			const observer = new SQL({ url: observerUrl(), max: 1 });
			const before = await commits(observer);

			process.env.PATH = `${fakeClaude(root)}:${saved.PATH ?? ""}`;
			process.env.HOME = join(root, "home");
			process.env.DATABASE_URL = observerUrl();

			try {
				const result = await autopilot(["--top", "2", "--state-dir", stateDir, "--runs", "1", "--agent", "claude"]);
				const after = await commits(observer);

				expect(result.pending).toEqual([]);
				expect(result.queries.map((query) => query.status)).toEqual(["verified", "verified"]);
				expect(result.agent).toMatchObject({ cli: "claude", calls: 4 });
				expect(readFileSync(result.report ?? "", "utf8")).toContain("4 calls to claude");
				expect(await committedXids(observer, before.xid, after.xid)).toBe(0);

				const probe = JSON.parse(readFileSync(join(root, "probe.json"), "utf8"));
				const compare = JSON.parse(readFileSync(join(root, "compare.json"), "utf8"));

				expect(new URL(probe.connection.url).pathname).toBe(new URL(url).pathname);
				expect(readFileSync(join(root, "refused.txt"), "utf8")).toContain("cannot pass --url to probe");
				expect(compare.result.candidateQuery).toBe("SELECT count(id) FROM users WHERE 2 > 1");
			} finally {
				Object.assign(process.env, saved);

				if (saved.DATABASE_URL === undefined) delete process.env.DATABASE_URL;

				await observer.close();
			}
		},
		TIMEOUT,
	);
});
