import type { ParseArgsConfig } from "node:util";
import type { Progress } from "@packages/tui/progress";
import type { Ui } from "@packages/tui/ui";
import { KhazadError, UsageError } from "./errors.ts";

/** Options of a command, in the shape `node:util` parseArgs expects. */
export type OptionSpec = NonNullable<ParseArgsConfig["options"]>;

/** Parsed option values, keyed by long option name. */
export type OptionValues = Record<string, string | boolean | (string | boolean)[] | undefined>;

/**
 * What a command receives: parsed options, positionals, the working directory, a lazy connection, the
 * `Ui` its human text is built with (plain unless stdout is a color terminal) and the `Progress` its long
 * steps report to (silent unless stderr animates). `databaseUrl` is the URL of that connection whatever set
 * it, read without connecting: a command never reads `--url` itself, which is one source among others.
 * `TSession` is the session type of the database package, kept generic so this kit depends on no driver.
 */
export interface CommandContext<TSession> {
	connect(): Promise<TSession>;
	databaseUrl(): string;
	values: OptionValues;
	positionals: string[];
	cwd: string;
	ui: Ui;
	progress: Progress;
}

/**
 * One finding a command reports: its rule id is what `--fail-on` matches; its hint and, when the query
 * came from a file, its `location` (file as given, 1-based line) are what `--sarif` writes.
 */
export interface CommandFinding {
	rule: string;
	hint: string;
	location?: { file: string; line: number };
	buffers?: number;
	fingerprint?: string;
	statement?: string;
}

/**
 * What a command prints: the human text, the value rendered by `--json`, and the findings it reports.
 * Contract: `findings` lists every finding of the output, the only place `--fail-on` looks; a command
 * that reports none leaves it out.
 */
export interface CommandOutput {
	text: string;
	json: unknown;
	findings?: readonly CommandFinding[];
	statements?: readonly string[];
	verdicts?: readonly string[];
}

/**
 * One CLI subcommand. `usage`, `summary` and `help` build `khazad --help`, which is the public contract.
 */
export interface Command<TSession> {
	name: string;
	usage: string;
	summary: string;
	options: OptionSpec;
	help: string;
	run(context: CommandContext<TSession>): Promise<CommandOutput>;
}

/** String option value, undefined when absent. */
export function stringOption(values: OptionValues, key: string): string | undefined {
	const value = values[key];

	return typeof value === "string" ? value : undefined;
}

/**
 * String option whose spec sets a `default`: parseArgs always fills it, so the default lives in the
 * spec only. Contract: throws a KhazadError (a bug, not bad input) when the value is absent.
 */
export function defaultedOption(values: OptionValues, key: string): string {
	const value = stringOption(values, key);

	if (value === undefined) throw new KhazadError(`option --${key} has no value: its spec needs a default.`);

	return value;
}

/** Repeatable string option, [] when absent. */
export function listOption(values: OptionValues, key: string): string[] {
	const value = values[key];

	if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");

	return typeof value === "string" ? [value] : [];
}

/** Boolean flag, false when absent. */
export function flagOption(values: OptionValues, key: string): boolean {
	return values[key] === true;
}

/** Comma separated option split into trimmed non-empty items. */
export function csvOption(values: OptionValues, key: string): string[] {
	return listOption(values, key)
		.flatMap((item) => item.split(","))
		.map((item) => item.trim())
		.filter((item) => item !== "");
}

/**
 * Whole number option, `fallback` when absent (none for an option whose spec sets a `default`).
 * Contract: throws a UsageError naming the option and its range unless it is an integer from 1 to `max`.
 */
export function boundedIntOption(values: OptionValues, key: string, max: number, fallback?: number): number {
	const value = Number(stringOption(values, key) ?? fallback);

	if (!Number.isInteger(value) || value < 1 || value > max)
		throw new UsageError(`--${key} expects an integer between 1 and ${max}.`);

	return value;
}
