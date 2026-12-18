import { join } from "node:path";
import { type Envelope, parseEnvelope } from "@packages/contract/envelope";

/** The khazad CLI entry point of this checkout, spawned by the bench as a user runs it. */
export const KHAZAD_CLI = join(import.meta.dir, "..", "apps", "cli", "src", "main.ts");

/** What one spawned khazad run printed and how it exited. */
export interface KhazadRun {
	stdout: string;
	stderr: string;
	exitCode: number;
}

/** Spawns `bun <khazad> ...args` in `cwd` and waits for it. Contract: never throws on a non zero exit. */
export async function spawnKhazad(args: string[], cwd: string): Promise<KhazadRun> {
	const run = Bun.spawn(["bun", KHAZAD_CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(run.stdout).text(),
		new Response(run.stderr).text(),
		run.exited,
	]);

	return { stdout, stderr, exitCode };
}

/** The `--json` envelope a khazad run printed, undefined when stdout holds no valid one. */
export function readEnvelope(stdout: string): Envelope | undefined {
	try {
		return parseEnvelope(JSON.parse(stdout));
	} catch {
		return undefined;
	}
}
