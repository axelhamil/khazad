import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
	type CommandContext,
	csvOption,
	defaultedOption,
	flagOption,
	listOption,
	type OptionSpec,
	type OptionValues,
	stringOption,
} from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { findingFingerprint, statementFingerprint } from "@packages/kit/fingerprint";
import type { Session } from "@packages/pg/connection";
import { assertMeasurableQuery, type MeasuredQuery } from "@packages/pg/guard";
import type { Measurement, PlanMode } from "../domain/measurement.ts";
import type { Finding, SourceLocation } from "../domain/plan-analysis.ts";
import type { MeasureInput, SetupScript } from "../infrastructure/measure.ts";
import type { CandidateChange } from "./comparison.ts";

export const READ_MEASURE_OPTIONS: OptionSpec = {
	params: { type: "string" },
	runs: { type: "string", default: "5" },
	setup: { type: "string", multiple: true },
	analyze: { type: "string", multiple: true },
	full: { type: "boolean" },
};

export const MEASURE_OPTIONS: OptionSpec = {
	...READ_MEASURE_OPTIONS,
	write: { type: "boolean" },
	generic: { type: "boolean" },
};

export const QUERY_SOURCE_OPTIONS: OptionSpec = {
	file: { type: "string", short: "f" },
	sql: { type: "string", short: "e" },
};

export const CANDIDATE_INDEX_OPTIONS: OptionSpec = {
	index: { type: "string", multiple: true },
	"index-file": { type: "string", multiple: true },
};

export async function readQuery(values: OptionValues, cwd: string): Promise<MeasuredQuery> {
	const file = stringOption(values, "file");
	const inline = stringOption(values, "sql");
	const write = flagOption(values, "write");

	if (file) return assertMeasurableQuery(readText(file, cwd), file, write);

	if (inline) return assertMeasurableQuery(inline, "-e", write);

	if (process.stdin.isTTY) throw new UsageError('no query: pass --file q.sql, -e "SELECT ..." or pipe it on stdin.');

	return assertMeasurableQuery(await Bun.stdin.text(), "stdin", write);
}

export function fileLocation(values: OptionValues, query: MeasuredQuery): SourceLocation | undefined {
	const file = stringOption(values, "file");

	return file ? { file, line: query.line } : undefined;
}

export function readCandidate(values: OptionValues, cwd: string, query: MeasuredQuery): CandidateChange {
	const file = stringOption(values, "after-file");
	const changes = { indexes: readCandidateIndexes(values, cwd), setupPaths: listOption(values, "after-setup") };

	if (!file) return { ...changes, query, location: fileLocation(values, query) };

	const rewrite = assertMeasurableQuery(readText(file, cwd), file, flagOption(values, "write"));

	return { ...changes, query: rewrite, location: { file, line: rewrite.line } };
}

export function readCandidateIndexes(values: OptionValues, cwd: string): string[] {
	const fromFiles = listOption(values, "index-file").map((path) => readText(path, cwd).trim());

	return [...listOption(values, "index"), ...fromFiles];
}

export function assertCandidate(command: string, query: MeasuredQuery, candidate: CandidateChange): void {
	const unchanged = candidate.query === query && candidate.indexes.length === 0 && candidate.setupPaths.length === 0;

	if (unchanged)
		throw new UsageError(`${command} needs a candidate: --after-file, --index, --index-file or --after-setup.`);
}

export function stamped<T extends Finding>(findings: T[], sql: string, location: SourceLocation | undefined): T[] {
	const statement = statementFingerprint(sql);

	return findings.map((finding) => ({
		...finding,
		...(location ? { location } : {}),
		fingerprint: findingFingerprint(finding.rule, statement, finding.node),
		statement,
	}));
}

export function located(measurement: Measurement, sql: string, location: SourceLocation | undefined): Measurement {
	return { ...measurement, findings: stamped(measurement.findings, sql, location) };
}

function readText(path: string, cwd: string): string {
	try {
		return readFileSync(resolve(cwd, path), "utf8");
	} catch {
		throw new UsageError(`cannot read ${path}: check the path (relative to ${cwd}).`);
	}
}

export function readParams(values: OptionValues): unknown[] {
	const raw = stringOption(values, "params");

	return raw ? paramsOf("params", raw) : [];
}

export function readParamSets(values: OptionValues, key: string): unknown[][] {
	return listOption(values, key).map((raw) => paramsOf(key, raw));
}

function paramsOf(key: string, raw: string): unknown[] {
	const parsed = parseJson(key, raw);

	if (!Array.isArray(parsed))
		throw new UsageError(`--${key} expects a JSON array such as '[42, "paid"]' (got ${raw}).`);

	return parsed;
}

function parseJson(key: string, raw: string): unknown {
	try {
		return JSON.parse(raw);
	} catch {
		throw new UsageError(`--${key} is not valid JSON: ${raw}`);
	}
}

export function readSetups(values: OptionValues, key: string, cwd: string): SetupScript[] {
	return setupScripts(listOption(values, key), key, cwd);
}

export function setupScripts(paths: string[], key: string, cwd: string): SetupScript[] {
	return paths.map((path) => ({
		label: `--${key} ${path}`,
		sql: readText(path, cwd),
	}));
}

function readRuns(values: OptionValues): number {
	const runs = Number(defaultedOption(values, "runs"));

	if (!Number.isInteger(runs) || runs < 1 || runs > 50)
		throw new UsageError("--runs expects an integer between 1 and 50.");

	return runs;
}

export type MeasureSettings = Omit<MeasureInput, "query" | "params" | "mode">;

type MeasureContext = Pick<CommandContext<Session>, "values" | "cwd" | "progress">;

export function measureSettings({ values, cwd, progress }: MeasureContext): MeasureSettings {
	return {
		progress,
		setups: readSetups(values, "setup", cwd),
		indexes: [],
		analyzeTables: csvOption(values, "analyze"),
		runs: readRuns(values),
		write: flagOption(values, "write"),
		checkResults: flagOption(values, "check-results"),
		full: flagOption(values, "full"),
	};
}

export function measureInput(
	context: MeasureContext,
	query: MeasuredQuery,
	params: unknown[],
	mode: PlanMode,
): MeasureInput {
	return { ...measureSettings(context), query, params, mode };
}
