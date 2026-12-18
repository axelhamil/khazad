import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { khazadRunner } from "../khazad-process.ts";

const PROJECT = realpathSync(tmpdir());
const run = khazadRunner({
	argv: [process.execPath, join(import.meta.dir, "fake-khazad.ts")],
	cwd: PROJECT,
	options: ["--timeout=5s"],
});

function leftovers(): string[] {
	return readdirSync(tmpdir()).filter((name) => name.startsWith("khazad-mcp-run-"));
}

describe("khazadRunner", () => {
	test("runs the command in the project with the server's options and the query on stdin", async () => {
		const { stdout, exitCode } = await run({ args: ["explain"], files: [], stdin: "SELECT 1" });

		expect(exitCode).toBe(0);
		expect(JSON.parse(stdout)).toMatchObject({
			args: ["explain", "--timeout=5s", "--json"],
			cwd: PROJECT,
			stdin: "SELECT 1",
		});
	});

	test("writes a candidate in a private directory, removed after the run and absent from the output", async () => {
		const before = leftovers();
		const { stdout } = await run({ args: ["compare"], files: [{ option: "after-file", text: "SELECT 2" }] });
		const { file } = JSON.parse(stdout);

		expect(file.text).toBe("SELECT 2");
		expect(file.dirMode).toBe(0o700);
		expect(file.path).toBe("after-file-1.sql");
		expect(leftovers()).toEqual(before);
	});

	test("a cancelled call stops khazad", async () => {
		const cancel = new AbortController();
		const started = performance.now();
		const pending = run({ args: ["explain", "--hang"], files: [], signal: cancel.signal });

		setTimeout(() => cancel.abort(), 50);

		expect((await pending).stopped).toBe("cancelled");
		expect(performance.now() - started).toBeLessThan(10_000);
		expect(existsSync(PROJECT)).toBe(true);
	});

	test("a call cancelled while it waited never starts", async () => {
		const { stdout, stopped } = await run({ args: ["explain"], files: [], signal: AbortSignal.abort() });

		expect({ stdout, stopped }).toEqual({ stdout: "", stopped: "cancelled" });
	});
});
