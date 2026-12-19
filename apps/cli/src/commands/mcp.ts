import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { type Command, flagOption, type OptionValues, stringOption } from "@packages/kit/command";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { MCP_ARGV } from "../package-root.ts";

const PATH_OPTIONS = ["project", "config"];
const VALUE_OPTIONS = ["url", "timeout", "lock-timeout"];
const REFUSED_OPTIONS: Record<string, string> = {
	json: "stdout is the MCP protocol",
	sarif: "stdout is the MCP protocol",
	record: "the runs the server starts follow state.record of the config",
	"fail-on": "a server has no exit code to gate on",
};
const STOP_SIGNALS = ["SIGINT", "SIGTERM"] as const;

const WAITING =
	"khazad mcp: waiting for an MCP client on stdin. Declare this command in your client instead of running it: https://axelhamil.github.io/khazad/mcp.html\n";

/**
 * `khazad mcp`: runs the MCP server shipped with this khazad (`apps/mcp`) as a child process on the same stdio,
 * until the client leaves. A process and not an import, so the CLI never loads the MCP SDK.
 */
export const mcpCommand: Command<unknown> = {
	name: "mcp",
	usage: "mcp [--allow-writes] [--project DIR]",
	summary: "MCP server over stdio: khazad as tools of any MCP client (Claude Code, Codex, Cursor, VS Code...)",
	options: { "allow-writes": { type: "boolean" }, project: { type: "string" } },
	help: [
		"  --allow-writes  let explain, investigate, compare, verify and advise-index run a statement that writes (rolled back);",
		"                  without it a write is refused and no tool input can allow one",
		"  --project DIR   project khazad works on (default: working directory): where the config and .env are read, and the",
		"                  only tree a tool may name a directory of; set it for a client with no project folder",
		"  database        as every command: config, env DATABASE_URL, .env; --url, --config, --timeout and --lock-timeout given",
		"                  here apply to every call. A tool input never names a database, a file, a setup or a snippet",
		"  tools           probe, statements, investigate, explain, advise-index, compare, verify, audit, security,",
		"                  migrations-lint, rules; each runs the command of that name and returns its --json result, cut to",
		"                  about 10,000 tokens, one at a time, stopped after 3 minutes",
		"  stdout is the MCP protocol: --json and --sarif are refused; so are --record (set state.record in the config) and",
		"                  --fail-on, which gate one run and not a server",
	].join("\n"),
	run: async ({ values, cwd }) => {
		refuseOptions(values);

		if (process.stdin.isTTY) process.stderr.write(WAITING);

		await serve([...MCP_ARGV, ...serverArgs(values, cwd)], cwd);

		return { text: "", json: {} satisfies CommandResult<"mcp"> };
	},
};

/** `fail-on` always holds a value: `none`, its default, asks for nothing. */
function refuseOptions(values: OptionValues): void {
	for (const [name, reason] of Object.entries(REFUSED_OPTIONS)) {
		const value = values[name];

		if (value !== undefined && value !== "none") throw new UsageError(`--${name} does not apply: ${reason}.`);
	}
}

function serverArgs(values: OptionValues, cwd: string): string[] {
	const paths = PATH_OPTIONS.map((name) => [name, existingPath(values, name, cwd)] as const);
	const others = VALUE_OPTIONS.map((name) => [name, stringOption(values, name)] as const);
	const given = [...paths, ...others].flatMap(([name, value]) => (value === undefined ? [] : [`--${name}=${value}`]));

	return flagOption(values, "allow-writes") ? ["--allow-writes", ...given] : given;
}

function existingPath(values: OptionValues, name: string, cwd: string): string | undefined {
	const given = stringOption(values, name);

	if (given === undefined) return undefined;

	const path = resolve(cwd, given);

	if (!existsSync(path)) throw new UsageError(`--${name} ${given}: no such path.`);

	return path;
}

async function serve(command: string[], cwd: string): Promise<void> {
	const server = Bun.spawn(command, { cwd, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
	let stopping = false;

	for (const signal of STOP_SIGNALS)
		process.once(signal, () => {
			stopping = true;
			server.kill(signal);
		});

	const exitCode = await server.exited;

	if (exitCode !== 0 && !stopping) throw new KhazadError(`the MCP server stopped with exit code ${exitCode}.`);
}
