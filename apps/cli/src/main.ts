#!/usr/bin/env bun
import { resolve } from "node:path";
import { resolveStateDir } from "@modules/state/infrastructure/state-dir";
import { type Regression, regressionsOf } from "@modules/state/services/regressions";
import { recordRun } from "@modules/state/services/run-recorder";
import type { KhazadConfig } from "@packages/contract/config";
import { failureEnvelope, successEnvelope } from "@packages/contract/envelope";
import { EXIT, type ExitCode } from "@packages/contract/exit-codes";
import { toSarif } from "@packages/contract/sarif";
import {
	type Command,
	type CommandFinding,
	type CommandOutput,
	defaultedOption,
	type OptionSpec,
	type OptionValues,
	stringOption,
} from "@packages/kit/command";
import { describeError, errorKind, UsageError } from "@packages/kit/errors";
import { openSession, type Session } from "@packages/pg/connection";
import { findGitRoot } from "@packages/pg/url";
import { type LiveProgress, liveProgress, type Progress, silentProgress } from "@packages/tui/progress";
import {
	detectTerminal,
	type Environment,
	type OutputStream,
	PLAIN_TERMINAL,
	type Terminal,
} from "@packages/tui/terminal";
import { plainUi, richUi, type Ui } from "@packages/tui/ui";
import packageJson from "../package.json" with { type: "json" };
import { type AgentSession, agentSession, assertAgentMay } from "./agent-session.ts";
import { COMMANDS } from "./cli.container.ts";
import { closeAfter } from "./close-after.ts";
import { parseCommandArgs } from "./command-args.ts";
import { applyConfig, ignoreFindings, resolveUrl } from "./config/apply-config.ts";
import { loadConfig } from "./config/load-config.ts";
import { contractFindings, exitCodeOf, type FailOn, parseFailOn } from "./exit.ts";

/** Options every command takes. */
export const GLOBAL_OPTIONS: OptionSpec = {
	url: { type: "string" },
	json: { type: "boolean" },
	sarif: { type: "boolean" },
	config: { type: "string" },
	timeout: { type: "string" },
	"lock-timeout": { type: "string" },
	"fail-on": { type: "string" },
	record: { type: "boolean" },
	help: { type: "boolean", short: "h" },
};

const GLOBAL_HELP = [
	"  --config FILE        project config (default khazad.config.ts at the git root); every setting below, --repo,",
	"                       --schema and --tenant-column: a flag wins over the config, the config over the default",
	"  --url URL            database URL (else config database, else env DATABASE_URL, else .env / .env.example up to the git root)",
	"  --json               machine output",
	"  --sarif              SARIF 2.1.0 log of the findings that have a file and line (--file, drizzle --run call site),",
	"                       uris relative to %SRCROOT% (the git root, else the working directory); a finding without",
	"                       one (-e, stdin, drizzle build mode) or outside that root is left out; not with --json",
	"  --timeout 30s        SET LOCAL statement_timeout (config thresholds.statementTimeout)",
	"  --lock-timeout 2s    SET LOCAL lock_timeout (config thresholds.lockTimeout)",
	"  --fail-on none       exit 1 when a finding matches: none (default), any, new, a security severity critical, high,",
	"                       medium or low (a security finding of that band or above, GitHub's security-severity bands 9.0,",
	"                       7.0, 4.0, 0.1), or rule ids rule_a,rule_b (config failOn; a config ignore entry with only a rule",
	"                       drops that rule's findings from --fail-on and --sarif)",
	"                       new: only a finding absent from .khazad/baseline.json, or accepted but up by more than 25 % and",
	"                       100 buffers since; no baseline file means every finding is new; the findings that fail are",
	"                       named on stderr; commands that report none (statements) never fail",
	"  --record             append one line to .khazad/runs.jsonl (config state.record, state.dir): command, rule ids,",
	"                       finding and statement fingerprints, verdicts; never a query or a value; explain, compare,",
	"                       investigate, drizzle, prisma, audit, security and migrations only, the others add no line",
	"                       (autopilot adds the verdicts it stores, with or without it)",
	"  -h, --help           help",
].join("\n");

const EXIT_CODES = [
	"Exit codes:",
	"  0  success, no finding matches --fail-on",
	"  1  a finding matches --fail-on",
	"  2  usage: missing or unknown command, bad option or argument, SQL khazad cannot run",
	"  3  unsafe target: the guard refused the database URL (no connection opened), or the server looks live or managed",
	"  4  database or runtime error (unreachable server, failed statement), even with --fail-on",
	"With --json, once the command is known, stdout holds one envelope, success or failure (ok false, result null),",
	"and messages go to stderr; an unknown command prints no envelope, only its message on stderr (exit 2).",
].join("\n");

const SAFETY = [
	"Safety: local databases only (localhost, 127.0.0.1, ::1, compose service names), never prod/staging/cloud, no override;",
	"URL parameters limited to port, user, password, ssl*, application_name, connect_timeout, host (a unix socket).",
	"The server is checked right after connecting, before any statement of yours: one in recovery, with a physical replica",
	"attached, or marked as Amazon RDS or Aurora, Google Cloud SQL, Azure or Neon is refused (exit 3, no override). Not",
	"detected: a tunnel to a self-hosted server without replica, AlloyDB, hosted Supabase.",
	"Everything runs in BEGIN [READ ONLY] ... ROLLBACK on one reserved connection: khazad never commits. Without --write",
	"your query runs read only, also after a setup or a candidate index: a function that writes is refused (exit 4).",
	"A write (--write, the autopilot, --run) runs for real, several times, then is rolled back. What stays: sequence values,",
	"dead tuples and WAL, effects of triggers outside the transaction; its row locks make other sessions wait meanwhile.",
	"Except planner counters: ANALYZE (--analyze, or in a setup) and CREATE INDEX update reltuples, relpages and the",
	"analyze counters in place, which ROLLBACK does not undo; investigate reads the table facts before them.",
	"Guards against accidents, not adversarial input: effects outside the transaction (dblink_exec, COPY TO PROGRAM,",
	"setval, replication slots, pg_terminate_backend) and a --run snippet's own connection are not rolled back (SECURITY.md).",
].join("\n");

/**
 * Full help text: every command with its usage and options, drawn by `ui` (plain by default).
 */
export function helpText(ui: Ui = plainUi): string {
	const commands = COMMANDS.map((command) => `khazad ${command.usage}\n  ${command.summary}\n${command.help}`).join(
		"\n\n",
	);

	return ui.help(
		`khazad: measure and optimize PostgreSQL queries on a local database (13 to 19)\n\n${commands}\n\nGlobal options:\n${GLOBAL_HELP}\n\n${EXIT_CODES}\n\n${SAFETY}\n`,
	);
}

/** The streams and environment a run reads and writes; the tests pass fakes. */
export interface Io {
	stdout: OutputStream;
	stderr: OutputStream;
	env: Environment;
}

const PROCESS_IO: Io = { stdout: process.stdout, stderr: process.stderr, env: process.env };

const HELP_NAMES = ["help", "--help", "-h"];
const MACHINE_FORMATS = ["--json", "--sarif"];
const SIGINT_EXIT = 130;

/**
 * Parses argv, runs the command on a guarded session and prints its output.
 * Contract: never throws; returns the exit code of `EXIT`: 0 ok, 1 a finding matches `--fail-on`,
 * 2 usage, 3 unsafe target, 4 database or runtime error. With `--json`, stdout holds exactly one
 * envelope, the failure one on error, and the human message goes to stderr only. Human text is styled
 * only on a color terminal (`detectTerminal`); live progress goes to stderr only, never with `--json` or
 * `--sarif`, and is erased before anything else is printed, on success and on failure.
 */
export async function main(argv: string[], cwd = process.cwd(), io: Io = PROCESS_IO): Promise<ExitCode> {
	const [name, ...rest] = argv;
	const command = COMMANDS.find((candidate) => candidate.name === name);
	const terminal = detectTerminal(io.env, io.stdout, io.stderr);
	const ui = uiFor(terminal);

	if (!command) return answerWithoutCommand(name, io, ui);

	const machine = rest.some((arg) => MACHINE_FORMATS.includes(arg));
	const progress = terminal.animate && !machine ? liveProgress(io.stderr, terminal) : silentProgress;

	try {
		const run = await withProgress(progress, () =>
			execute(command, rest, cwd, { ui, progress, stderr: io.stderr, env: io.env }),
		);

		printLine(io.stdout, run.printed);

		return run.exitCode;
	} catch (error) {
		return reportFailure(io, command.name, error, rest.includes("--json"));
	}
}

function answerWithoutCommand(name: string | undefined, io: Io, ui: Ui): ExitCode {
	if (!name) {
		io.stderr.write(helpText());

		return EXIT.usage;
	}

	if (HELP_NAMES.includes(name)) {
		io.stdout.write(helpText(ui));

		return EXIT.ok;
	}

	io.stderr.write(
		`khazad: unknown command "${name}". Commands: ${COMMANDS.map((item) => item.name).join(", ")}. See khazad --help.\n`,
	);

	return EXIT.usage;
}

/**
 * Runs one command and returns what it prints, whatever `--fail-on` decides; used by the tests. The text
 * is styled for `terminal` (plain by default); progress is silent.
 * Contract: throws what the command throws.
 */
export async function runCommand(
	command: Command<Session>,
	args: string[],
	cwd: string,
	terminal: Terminal = PLAIN_TERMINAL,
): Promise<string> {
	const display = { ui: uiFor(terminal), progress: silentProgress, stderr: process.stderr, env: process.env };
	const run = await execute(command, args, cwd, display);

	return run.printed;
}

function uiFor(terminal: Terminal): Ui {
	return terminal.color ? richUi(terminal) : plainUi;
}

async function withProgress<T>(progress: LiveProgress, work: () => Promise<T>): Promise<T> {
	if (progress === silentProgress) return work();

	const interrupted = () => {
		progress.stop();
		process.exit(SIGINT_EXIT);
	};

	process.once("SIGINT", interrupted);

	try {
		return await work();
	} finally {
		process.off("SIGINT", interrupted);
		progress.stop();
	}
}

interface Run {
	printed: string;
	exitCode: typeof EXIT.ok | typeof EXIT.findings;
}

interface Display {
	ui: Ui;
	progress: Progress;
	stderr: OutputStream;
	env: Environment;
}

interface Settings {
	config: KhazadConfig | undefined;
	values: OptionValues;
	stateDir: string;
	failOn: FailOn;
	agent: AgentSession | undefined;
}

interface Executed {
	output: CommandOutput;
	session: Session | undefined;
}

async function execute(command: Command<Session>, args: string[], cwd: string, display: Display): Promise<Run> {
	const { values: flags, positionals } = parseCommandArgs(command, args, GLOBAL_OPTIONS);

	if (flags.help === true) return { printed: commandHelp(command, display.ui), exitCode: EXIT.ok };

	if (flags.sarif === true && flags.json === true)
		throw new UsageError("--sarif and --json are two output formats: pass one of them.");

	const agent = agentSession(display.env);

	if (agent) assertAgentMay(agent, command.name, flags);

	const settings = { ...(await resolveSettings(command, flags, cwd, display.stderr)), agent };
	const executed = await runOnSession(command, positionals, cwd, settings, display);

	return conclude(command.name, executed, cwd, settings, display.ui);
}

function commandHelp(command: Command<Session>, ui: Ui): string {
	return ui.help(`khazad ${command.usage}\n  ${command.summary}\n${command.help}\n\nGlobal options:\n${GLOBAL_HELP}`);
}

async function resolveSettings(
	command: Command<Session>,
	flags: OptionValues,
	cwd: string,
	stderr: OutputStream,
): Promise<Omit<Settings, "agent">> {
	const configFree = CONFIG_FREE_COMMANDS.includes(command.name);
	const config = configFree ? undefined : await loadConfig(cwd, stringOption(flags, "config"));
	const values = configFree
		? { "fail-on": "none", ...flags }
		: applyConfig(flags, config, optionsFilledFromConfig(command));
	const stateDir = resolveStateDir(cwd, config?.state?.dir);
	const failOn = parseFailOn(defaultedOption(values, "fail-on"), (findings) =>
		nameRegressions(regressionsOf(stateDir, findings), stderr),
	);

	return { config, values, stateDir, failOn };
}

async function runOnSession(
	command: Command<Session>,
	positionals: string[],
	cwd: string,
	{ config, values, agent }: Settings,
	{ ui, progress }: Display,
): Promise<Executed> {
	let session: Session | undefined;
	const database = () => agent?.database ?? resolveUrl(stringOption(values, "url"), config, cwd);
	const connect = async () => {
		if (!session) progress.step("connecting");

		session ??= await openSession({
			resolved: database(),
			statementTimeout: defaultedOption(values, "timeout"),
			lockTimeout: defaultedOption(values, "lock-timeout"),
		});

		return session;
	};

	const output = await closeAfter(
		() => command.run({ connect, databaseUrl: () => database().url, values, positionals, cwd, ui, progress }),
		async () => session?.close(),
	);

	return { output, session };
}

function conclude(
	name: string,
	{ output, session }: Executed,
	cwd: string,
	{ config, values, stateDir, failOn, agent }: Settings,
	ui: Ui,
): Run {
	const findings = ignoreFindings(output.findings ?? [], config);

	if (!agent && (values.record === true || config?.state?.record === true)) record(name, output, findings, stateDir);

	return {
		exitCode: failOn(findings) ? EXIT.findings : EXIT.ok,
		printed: render(name, output, { findings, session, values, cwd, ui }),
	};
}

function nameRegressions(regressions: readonly Regression[], stderr: OutputStream): readonly Regression[] {
	for (const { finding, reason } of regressions)
		stderr.write(
			`khazad: ${reason} finding ${finding.fingerprint ?? "(no fingerprint)"} ${finding.rule}: ${finding.hint}\n`,
		);

	return regressions;
}

function record(name: string, output: CommandOutput, findings: readonly CommandFinding[], stateDir: string): void {
	const reports = output.findings || output.statements || output.verdicts;

	if (!reports || LEDGER_READERS.includes(name)) return;

	recordRun(stateDir, {
		command: name,
		findings,
		statements: output.statements ?? [],
		verdicts: output.verdicts ?? [],
	});
}

/** Commands whose findings come from the ledger: recorded, they would be the last run `baseline` reads. */
const LEDGER_READERS = ["diff"];

const COMPOSE_REPO_COMMANDS = ["probe"];

/** Commands that read no project config and see the flags alone: `mcp` leaves the config to each run it starts. */
const CONFIG_FREE_COMMANDS = ["init", "mcp"];

function optionsFilledFromConfig(command: Command<Session>): string[] {
	return COMPOSE_REPO_COMMANDS.includes(command.name) ? [] : Object.keys(command.options);
}

function reportFailure(io: Io, name: string, error: unknown, json: boolean): ExitCode {
	const message = describeError(error);

	io.stderr.write(`khazad ${name}: ${message}\n`);

	if (json) printLine(io.stdout, JSON.stringify(failureEnvelope(name, { code: errorKind(error), message }), null, 2));

	return exitCodeOf(error);
}

function printLine(stream: OutputStream, text: string): void {
	if (text === "") return;

	stream.write(text.endsWith("\n") ? text : `${text}\n`);
}

interface Rendering {
	findings: readonly CommandFinding[];
	session: Session | undefined;
	values: OptionValues;
	cwd: string;
	ui: Ui;
}

function render(name: string, output: CommandOutput, { findings, session, values, cwd, ui }: Rendering): string {
	if (values.json === true) return JSON.stringify(successEnvelope(name, output.json, session), null, 2);

	if (values.sarif === true) return JSON.stringify(sarifLog(findings, cwd), null, 2);

	if (!session) return output.text;

	const connection = ui.connection({
		url: session.origin.url,
		source: session.origin.source,
		version: session.capabilities.version,
	});

	return `${connection}\n${output.text}`;
}

function sarifLog(findings: readonly CommandFinding[], cwd: string) {
	const absolute = resolve(cwd);
	const paths = { root: findGitRoot(absolute) ?? absolute, cwd: absolute };

	return toSarif(contractFindings(findings), { name: "khazad", version: packageJson.version }, paths);
}

if (import.meta.main) process.exitCode = await main(Bun.argv.slice(2));
