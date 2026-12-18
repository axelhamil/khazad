#!/usr/bin/env bun
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { AUTOPILOT_DIR, AUTOPILOT_FILES } from "@packages/contract/autopilot";
import { parseEnvelope } from "@packages/contract/envelope";
import { EXIT, type ExitCode } from "@packages/contract/exit-codes";
import { STATE_DIR } from "@packages/contract/state";
import { describeError, UsageError } from "@packages/kit/errors";
import { statementFingerprint } from "@packages/kit/fingerprint";
import { isObject } from "@packages/kit/values";
import { assertLocalDatabase } from "@packages/pg/guard";
import { commitSql } from "@packages/test/helpers";
import { startHypopgContainer } from "@packages/test/hypopg-server";
import { SQL } from "bun";
import {
	type AgentEvalQuery,
	type AgentEvalResult,
	type AgentUsage,
	agentTotals,
	judgeQuery,
	parseAgentEvalResult,
	renderAgentTable,
} from "./agent-results.ts";
import { KHAZAD_CLI, spawnKhazad } from "./khazad-process.ts";
import { defaultAppDir, loadRealAppDatabase, prepareApp, REAL_APP, snippetFiles } from "./real-app.ts";
import { AGENT_ACCEPTED_FIXES } from "./real-app-labels.ts";

const ROOT = join(import.meta.dir, "..");
const CONTAINER = "khazad-agent-eval-pg18";
const DEFAULT_MODEL = "claude-sonnet-5-5";
const DEFAULT_OUT = join(ROOT, "docs", "eval", "agent-eval.json");
const WORKLOAD_CALLS = 20;

interface Options {
	model: string;
	top: string;
	dir: string;
	url?: string;
	out: string;
	budget: string;
}

interface AppQuery {
	run: string;
	sql: string;
	params: unknown[];
}

async function main(argv: string[]): Promise<ExitCode> {
	const options = parseOptions(argv);

	if (options.url) assertLocalDatabase(options.url);

	prepareApp(options.dir);

	const server = options.url ? { url: options.url, stop: () => {} } : startHypopgContainer(CONTAINER);

	try {
		const url = await loadRealAppDatabase(server.url, options.dir);
		const queries = await appQueries(options.dir);

		await replayWorkload(url, queries);
		await installAgents(options.dir);

		const usage = runAgent(options, url);
		const result = resultOf(options, readRun(options.dir, queries), usage);

		writeResult(options.out, result);
		process.stdout.write(`${renderAgentTable(result)}\nwritten: ${options.out}\n`);

		return EXIT.ok;
	} finally {
		server.stop();
	}
}

async function appQueries(appDir: string): Promise<AppQuery[]> {
	const queries: AppQuery[] = [];

	for (const file of await snippetFiles()) {
		const schema = join(appDir, "lib", "db", "schema.ts");
		const args = ["drizzle", file, "--repo", appDir, "--schema", schema, "--sql-only", "--json"];
		const { stdout } = await spawnKhazad(args, appDir);
		const envelope = parseEnvelope(JSON.parse(stdout));
		const groups = envelope.ok && isObject(envelope.result) ? envelope.result.groups : undefined;

		if (!Array.isArray(groups)) throw new Error(`${basename(file)}: khazad drizzle --sql-only gave no statement`);

		for (const group of groups)
			if (isObject(group) && typeof group.sql === "string" && Array.isArray(group.params))
				queries.push({ run: basename(file, ".ts"), sql: group.sql, params: group.params });
	}

	return queries;
}

async function replayWorkload(url: string, queries: readonly AppQuery[]): Promise<void> {
	await commitSql(url, "CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
	await commitSql(url, "SELECT pg_stat_statements_reset()");

	const client = new SQL({ url, max: 1 });

	try {
		for (const query of queries)
			for (let call = 0; call < WORKLOAD_CALLS; call++) await client.unsafe(query.sql, query.params);
	} finally {
		await client.close();
	}
}

async function installAgents(appDir: string): Promise<void> {
	const claude = join(appDir, ".claude");
	const args = ["install", "--harness", "claude", "--dir", join(claude, "agents")];
	const install = await spawnKhazad([...args, "--commands-dir", join(claude, "commands"), "--copy", "--force"], ROOT);

	if (install.exitCode !== 0) throw new Error(`khazad install failed: ${install.stderr.trim()}`);

	rmSync(join(appDir, STATE_DIR, AUTOPILOT_DIR), { recursive: true, force: true });
	mkdirSync(binDir(appDir), { recursive: true });
	writeFileSync(join(binDir(appDir), "khazad"), `#!/bin/sh\nexec bun "${KHAZAD_CLI}" "$@"\n`, { mode: 0o755 });
}

function binDir(appDir: string): string {
	return join(appDir, STATE_DIR, "bin");
}

function runAgent(options: Options, url: string): AgentUsage & { models: string[] } {
	const run = Bun.spawnSync(
		[
			"claude",
			"-p",
			`/khazad-autopilot ${options.top}`,
			"--model",
			options.model,
			"--output-format",
			"json",
			"--setting-sources",
			"project",
			"--strict-mcp-config",
			"--no-session-persistence",
			"--permission-mode",
			"acceptEdits",
			"--allowedTools",
			"Bash(khazad:*)",
			"Read",
			"Write",
			"Glob",
			"Grep",
			"Task",
			"Agent",
			"--max-budget-usd",
			options.budget,
		],
		{
			cwd: options.dir,
			env: { ...process.env, DATABASE_URL: url, PATH: `${binDir(options.dir)}:${process.env.PATH ?? ""}` },
			stdout: "pipe",
			stderr: "pipe",
		},
	);

	return usageOf(run.stdout.toString(), run.stderr.toString());
}

function usageOf(stdout: string, stderr: string): AgentUsage & { models: string[] } {
	const output: unknown = JSON.parse(stdout || "null");

	if (!isObject(output) || !isObject(output.modelUsage))
		throw new Error(`claude gave no usage: ${stderr.trim() || stdout.slice(0, 500)}`);

	const models = Object.entries(output.modelUsage).flatMap(([name, usage]) =>
		isObject(usage) ? [{ name, usage }] : [],
	);
	const sum = (field: string) => models.reduce((total, { usage }) => total + numberOr0(usage[field]), 0);

	return {
		models: models.map(({ name }) => name),
		inputTokens: sum("inputTokens"),
		outputTokens: sum("outputTokens"),
		cacheReadTokens: sum("cacheReadInputTokens"),
		cacheWriteTokens: sum("cacheCreationInputTokens"),
		costUsd: numberOr0(output.total_cost_usd),
		durationMs: numberOr0(output.duration_ms),
	};
}

function numberOr0(value: unknown): number {
	return typeof value === "number" ? value : 0;
}

function readRun(appDir: string, queries: readonly AppQuery[]): AgentEvalQuery[] {
	const root = join(appDir, STATE_DIR, AUTOPILOT_DIR);
	const id = existsSync(root) ? readdirSync(root).sort().at(-1) : undefined;

	if (!id) throw new Error(`the agent left no autopilot run in ${root}`);

	const shapes = new Map(queries.map((query) => [shapeOf(query.sql), query.run]));
	const texts = statementTexts(join(root, id, AUTOPILOT_FILES.statements));
	const runs = new Map(texts.map((text) => [statementFingerprint(text), shapes.get(shapeOf(text)) ?? ""]));
	const dir = join(root, id, "queries");

	return readdirSync(dir)
		.sort()
		.map((name) => queryOutcome(join(dir, name), name.replace("-", ":"), runs));
}

function statementTexts(path: string): string[] {
	const envelope = readJson(path);
	const rows = isObject(envelope) && isObject(envelope.result) ? envelope.result.rows : undefined;

	if (!Array.isArray(rows)) return [];

	return rows.flatMap((row: unknown) => (isObject(row) && typeof row.query === "string" ? [row.query] : []));
}

function shapeOf(sql: string): string {
	return sql
		.replace(/'(?:[^']|'')*'/g, "?")
		.replace(/\$\d+/g, "?")
		.replace(/\b(?:\d+|true|false)\b/gi, "?")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
}

function queryOutcome(dir: string, statement: string, runs: Map<string, string>): AgentEvalQuery {
	const run = runs.get(statement) || null;
	const analysis = readJson(join(dir, AUTOPILOT_FILES.analysis));
	const indexes = isObject(analysis) && Array.isArray(analysis.indexes) ? analysis.indexes.map(String) : [];
	const verify = verifyDecision(readJson(join(dir, AUTOPILOT_FILES.verify)));
	const verifier = verifierDecision(readJson(join(dir, AUTOPILOT_FILES.verdict)));
	const judged = judgeQuery(run ? AGENT_ACCEPTED_FIXES[run] : undefined, indexes, verifier);

	return {
		run,
		statement,
		decision: decisionOf(dir, analysis),
		indexes,
		verify,
		verifier,
		expected: run ? judged.expected : "unlabeled",
		correct: run ? judged.correct : null,
	};
}

function decisionOf(dir: string, analysis: unknown): AgentEvalQuery["decision"] {
	if (existsSync(join(dir, AUTOPILOT_FILES.failure))) return "failed";

	if (isObject(analysis) && (analysis.decision === "propose" || analysis.decision === "no_fix"))
		return analysis.decision;

	return "pending";
}

function verifyDecision(envelope: unknown): AgentEvalQuery["verify"] {
	const verdict = isObject(envelope) && isObject(envelope.result) ? envelope.result.verdict : undefined;
	const decision = isObject(verdict) ? verdict.decision : undefined;

	return decision === "keep" || decision === "reject" ? decision : null;
}

function verifierDecision(verdict: unknown): AgentEvalQuery["verifier"] {
	const decision = isObject(verdict) ? verdict.decision : undefined;

	if (decision === "confirmed" || decision === "downgraded" || decision === "rejected") return decision;

	return null;
}

function readJson(path: string): unknown {
	if (!existsSync(path)) return undefined;

	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined;
	}
}

function resultOf(
	options: Options,
	queries: AgentEvalQuery[],
	usage: AgentUsage & { models: string[] },
): AgentEvalResult {
	const { models, ...totalsUsage } = usage;

	return {
		schemaVersion: 1,
		date: new Date().toISOString(),
		model: options.model,
		models,
		harness: "claude-code",
		app: { repository: REAL_APP.repository, commit: REAL_APP.commit },
		khazadCommit: Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: ROOT }).stdout.toString().trim(),
		queries,
		usage: totalsUsage,
		totals: agentTotals(queries, totalsUsage),
	};
}

function writeResult(out: string, result: AgentEvalResult): void {
	const parsed = parseAgentEvalResult(JSON.parse(JSON.stringify(result)));

	if (!parsed.ok) throw new Error(`the result breaks its schema: ${parsed.reasons.join("; ")}`);

	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, `${JSON.stringify(result, null, "\t")}\n`);
	writeFileSync(out.replace(/\.json$/, ".md"), `${renderAgentTable(result)}\n`);
}

function parseOptions(argv: string[]): Options {
	try {
		const { values } = parseArgs({
			args: argv,
			options: {
				model: { type: "string", default: DEFAULT_MODEL },
				top: { type: "string", default: "5" },
				dir: { type: "string", default: defaultAppDir() },
				url: { type: "string" },
				out: { type: "string", default: DEFAULT_OUT },
				"budget-usd": { type: "string", default: "20" },
			},
			strict: true,
		});
		const { "budget-usd": budget, ...rest } = values;

		return { ...rest, budget };
	} catch (error) {
		throw new UsageError(
			`${describeError(error)}\nusage: pnpm eval:agent [--model ID] [--top N] [--budget-usd N] [--out FILE] [--url URL] [--dir DIR]`,
		);
	}
}

if (import.meta.main)
	process.exitCode = await main(Bun.argv.slice(2)).catch((error: unknown) => {
		process.stderr.write(`eval:agent: ${describeError(error)}\n`);

		return error instanceof UsageError ? EXIT.usage : EXIT.error;
	});
