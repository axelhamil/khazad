import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

/** How long one khazad run may take before it is stopped; what `khazad mcp --help` and `docs/mcp.md` quote. */
export const RUN_TIMEOUT_MINUTES = 3;

/** A text handed to khazad in a private temporary file, passed as `--<option>=<path>`. */
export interface OptionFile {
	option: string;
	text: string;
}

/** One khazad run a tool asks for; `signal` is the client giving up on the call. */
export interface KhazadRequest {
	args: readonly string[];
	files: readonly OptionFile[];
	stdin?: string;
	signal?: AbortSignal;
}

/** What one khazad run left: its stdout (the `--json` envelope), its exit code, and why it was stopped if it was. */
export interface KhazadRun {
	stdout: string;
	stderr: string;
	exitCode: number;
	stopped?: "timeout" | "cancelled";
}

export type RunKhazad = (request: KhazadRequest) => Promise<KhazadRun>;

interface RunnerOptions {
	argv: readonly string[];
	cwd: string;
	options: readonly string[];
}

const CANCELLED: KhazadRun = { stdout: "", stderr: "", exitCode: 1, stopped: "cancelled" };

/**
 * Runs the khazad CLI as a child process with `--json`, in the project of the server, with the options the person
 * who started the server chose (`options`).
 * Contract: the arguments come from the tool specs, never from the client as is; the database is whatever the CLI
 * resolves and goes through its guard. SQL travels on stdin or in files only this user can read, removed
 * afterwards, and their directory is taken out of the output. Never throws on a failed run: the exit code says.
 */
export function khazadRunner({ argv, cwd, options }: RunnerOptions): RunKhazad {
	return async ({ args, files, stdin, signal }) => {
		if (signal?.aborted) return CANCELLED;

		const dir = files.length > 0 ? await mkdtemp(join(tmpdir(), "khazad-mcp-run-")) : undefined;

		try {
			const fileArgs = dir ? await writeFiles(dir, files) : [];
			const run = await spawnKhazad([...argv, ...args, ...fileArgs, ...options, "--json"], { cwd, stdin, signal });

			return dir ? withoutDirectory(run, dir) : run;
		} finally {
			if (dir) await rm(dir, { recursive: true, force: true });
		}
	};
}

async function writeFiles(dir: string, files: readonly OptionFile[]): Promise<string[]> {
	return Promise.all(
		files.map(async ({ option, text }, index) => {
			const path = join(dir, `${option}-${index + 1}.sql`);

			await writeFile(path, text, { mode: 0o600 });

			return `--${option}=${path}`;
		}),
	);
}

interface SpawnOptions {
	cwd: string;
	stdin: string | undefined;
	signal: AbortSignal | undefined;
}

async function spawnKhazad(command: string[], { cwd, stdin, signal }: SpawnOptions): Promise<KhazadRun> {
	const child = Bun.spawn(command, {
		cwd,
		stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
		stdout: "pipe",
		stderr: "pipe",
		timeout: RUN_TIMEOUT_MINUTES * 60_000,
		signal,
	});

	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);

	if (child.signalCode === null) return { stdout, stderr, exitCode };

	return { stdout, stderr, exitCode, stopped: signal?.aborted ? "cancelled" : "timeout" };
}

function withoutDirectory(run: KhazadRun, dir: string): KhazadRun {
	const clean = (text: string) => text.replaceAll(`${dir}${sep}`, "");

	return { ...run, stdout: clean(run.stdout), stderr: clean(run.stderr) };
}
