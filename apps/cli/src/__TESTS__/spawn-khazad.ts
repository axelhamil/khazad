import { join } from "node:path";
import { FIXTURES } from "@packages/test/helpers";

const MAIN = join(import.meta.dir, "..", "main.ts");

/** What one spawned khazad run printed and how it exited. */
export interface KhazadRun {
	code: number;
	stdout: string;
	stderr: string;
}

/** Runs the khazad binary from the fixtures directory, as a user would, and waits for it. */
export async function khazad(
	args: string[],
	env: Record<string, string | undefined> = process.env,
): Promise<KhazadRun> {
	const child = Bun.spawn(["bun", MAIN, ...args], { cwd: FIXTURES, env, stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);

	return { code, stdout, stderr };
}
