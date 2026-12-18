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

/** Options of every command that measures a read query: params, runs, setups, --analyze, --full. */
export const READ_MEASURE_OPTIONS: OptionSpec = {
	params: { type: "string" },
	runs: { type: "string", default: "5" },
	setup: { type: "string", multiple: true },
	analyze: { type: "string", multiple: true },
	full: { type: "boolean" },
};

/** Options shared by every command that measures a query (explain, compare, drizzle). */
export const MEASURE_OPTIONS: OptionSpec = {
	...READ_MEASURE_OPTIONS,
	write: { type: "boolean" },
	generic: { type: "boolean" },
};

/** Options that give the query text: a file, an inline statement, or stdin. */
export const QUERY_SOURCE_OPTIONS: OptionSpec = {
	file: { type: "string", short: "f" },
	sql: { type: "string", short: "e" },
};

/**
 * Reads the query from `--file`, `-e` or stdin (in that order) and validates it.
 * Contract: throws a UsageError when no source is given or the SQL is not measurable.
 */
export async function readQuery(values: OptionValues, cwd: string): Promise<MeasuredQuery> {
	const file = stringOption(values, "file");
	const inline = stringOption(values, "sql");
	const write = flagOption(values, "write");

	if (file) return assertMeasurableQuery(readText(file, cwd), file, write);

	if (inline) return assertMeasurableQuery(inline, "-e", write);

	if (process.stdin.isTTY) throw new UsageError('no query: pass --file q.sql, -e "SELECT ..." or pipe it on stdin.');

	return assertMeasurableQuery(await Bun.stdin.text(), "stdin", write);
}

/**
 * Where a query read from `--file` sits: the path as given and the line its statement starts on.
 * Undefined for `-e` and stdin: no file, so no location is made up.
 */
export function fileLocation(values: OptionValues, query: MeasuredQuery): SourceLocation | undefined {
	const file = stringOption(values, "file");

	return file ? { file, line: query.line } : undefined;
}

/**
 * The findings of a statement, each stamped with its fingerprint (rule, statement, node) and the
 * fingerprint of the statement, and with the location of the query when known.
 */
export function stamped<T extends Finding>(findings: T[], sql: string, location: SourceLocation | undefined): T[] {
	const statement = statementFingerprint(sql);

	return findings.map((finding) => ({
		...finding,
		...(location ? { location } : {}),
		fingerprint: findingFingerprint(finding.rule, statement, finding.node),
		statement,
	}));
}

/** The measurement with its findings stamped for the query it was measured on. */
export function located(measurement: Measurement, sql: string, location: SourceLocation | undefined): Measurement {
	return { ...measurement, findings: stamped(measurement.findings, sql, location) };
}

/**
 * Reads a file relative to the working directory with an actionable error when missing.
 */
export function readText(path: string, cwd: string): string {
	try {
		return readFileSync(resolve(cwd, path), "utf8");
	} catch {
		throw new UsageError(`cannot read ${path}: check the path (relative to ${cwd}).`);
	}
}

/**
 * Parses `--params` as a JSON array bound to $1..$n, [] when absent.
 */
export function readParams(values: OptionValues): unknown[] {
	const raw = stringOption(values, "params");

	return raw ? paramsOf("params", raw) : [];
}

/** Parses each value of a repeatable params option (`--also-params`) as a JSON array bound to $1..$n. */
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

/** Setup scripts from a repeatable file option. */
export function readSetups(values: OptionValues, key: string, cwd: string): SetupScript[] {
	return setupScripts(listOption(values, key), key, cwd);
}

/** Setup scripts read from these paths, labelled with the option that named them. */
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

/** Everything of a measurement input that comes from the options, whatever the query. */
export type MeasureSettings = Omit<MeasureInput, "query" | "params" | "mode">;

/** What a measurement reads from its command context: the options, the directory and the progress. */
export type MeasureContext = Pick<CommandContext<Session>, "values" | "cwd" | "progress">;

/**
 * Reads the measurement options once (setups, --analyze, --runs, --write, --check-results, --full).
 */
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

/**
 * Builds the measurement input shared by explain, compare and drizzle from the parsed options.
 */
export function measureInput(
	context: MeasureContext,
	query: MeasuredQuery,
	params: unknown[],
	mode: PlanMode,
): MeasureInput {
	return { ...measureSettings(context), query, params, mode };
}
