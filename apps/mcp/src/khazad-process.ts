import { join } from "node:path";

const CLI_MAIN = join(import.meta.dir, "..", "..", "cli", "src", "main.ts");
const RUN_TIMEOUT_MS = 180_000;

/** What one khazad run left: its stdout (the `--json` envelope) and its exit code. */
export interface KhazadRun {
	stdout: string;
	stderr: string;
	exitCode: number;
}

/**
 * Runs the khazad CLI of this checkout as a child process with `--json`, in the working directory of
 * the server, sending `stdin` as the query text when given.
 * Contract: the arguments come from the fixed argv builders of `tools.ts`, never from the client; the
 * database URL is whatever the CLI resolves (config, env `DATABASE_URL`, `.env`) and goes through its
 * guard, so the server adds no way to name a database. Never throws on a failed run: the exit code says.
 */
export async function runKhazad(args: readonly string[], stdin?: string): Promise<KhazadRun> {
	const child = Bun.spawn([process.execPath, CLI_MAIN, ...args, "--json"], {
		cwd: process.cwd(),
		stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
		stdout: "pipe",
		stderr: "pipe",
		timeout: RUN_TIMEOUT_MS,
	});

	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);

	return { stdout, stderr, exitCode };
}
