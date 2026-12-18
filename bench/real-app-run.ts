#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { parseEnvelope } from "@packages/contract/envelope";
import { EXIT, type ExitCode } from "@packages/contract/exit-codes";
import { describeError, UsageError } from "@packages/kit/errors";
import { assertLocalDatabase } from "@packages/pg/guard";
import { startHypopgContainer } from "@packages/test/hypopg-server";
import { NOISY_RULES } from "./defects.ts";
import { type Finding, findingsIn } from "./findings.ts";
import { spawnKhazad } from "./khazad-process.ts";
import { defaultAppDir, loadRealAppDatabase, prepareApp, REAL_APP, type RealAppRun, realAppRuns } from "./real-app.ts";
import { REAL_APP_LABELS } from "./real-app-labels.ts";
import { type ObservedFinding, scoreRealApp, summarizeRealApp } from "./real-app-score.ts";

const CONTAINER = "khazad-real-app-pg18";

/**
 * Runs one khazad command on the real app, from the app directory (code locations come out relative to it), and
 * returns its findings keyed for the labels, noisy timing rules left out. Contract: throws when khazad does not
 * print a success envelope, so a broken run never reads as zero findings.
 */
export async function observeRun(run: RealAppRun, appDir: string, url: string): Promise<ObservedFinding[]> {
	const database = run.database ? ["--url", url] : [];
	const { stdout, stderr } = await spawnKhazad([...run.args, ...database, "--json"], appDir);
	const envelope = readEnvelope(stdout);

	if (envelope?.ok !== true)
		throw new Error(`${run.id}: khazad failed: ${envelope?.error?.message ?? stderr.trim().split("\n")[0]}`);

	return findingsIn(envelope.result)
		.filter((finding) => !NOISY_RULES.includes(finding.rule))
		.map((finding) => ({ run: run.id, rule: finding.rule, object: objectOf(finding) }));
}

function objectOf(finding: Finding): string {
	return finding.location ? `${finding.location.file}:${finding.location.line}` : finding.node;
}

function readEnvelope(stdout: string): ReturnType<typeof parseEnvelope> | undefined {
	try {
		return parseEnvelope(JSON.parse(stdout));
	} catch {
		return undefined;
	}
}

async function main(argv: string[]): Promise<ExitCode> {
	const { url, dir = defaultAppDir() } = parseOptions(argv);

	if (url) assertLocalDatabase(url);

	process.stdout.write(`app: ${REAL_APP.repository} at ${REAL_APP.commit} (${REAL_APP.license}) in ${dir}\n`);
	prepareApp(dir);

	const server = url ? { url, stop: () => {} } : startHypopgContainer(CONTAINER);

	try {
		const appUrl = await loadRealAppDatabase(server.url, dir);
		const observed: ObservedFinding[] = [];

		for (const run of await realAppRuns(dir)) observed.push(...(await observeRun(run, dir, appUrl)));

		const { lines, exitCode } = summarizeRealApp(scoreRealApp(REAL_APP_LABELS, observed));

		process.stdout.write(`${lines.join("\n")}\n`);

		return exitCode;
	} finally {
		server.stop();
	}
}

function parseOptions(argv: string[]): { url?: string; dir?: string } {
	try {
		const { values } = parseArgs({
			args: argv,
			options: { url: { type: "string" }, dir: { type: "string" } },
			strict: true,
		});

		return values;
	} catch (error) {
		throw new UsageError(`${describeError(error)}\nusage: pnpm eval:real [--url URL] [--dir DIR]`);
	}
}

if (import.meta.main)
	process.exitCode = await main(Bun.argv.slice(2)).catch((error: unknown) => {
		process.stderr.write(`eval:real: ${describeError(error)}\n`);

		return error instanceof UsageError ? EXIT.usage : EXIT.error;
	});
