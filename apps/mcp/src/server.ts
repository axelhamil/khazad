import { McpServer } from "@modelcontextprotocol/server";
import { type KhazadRun, runKhazad } from "./khazad-process.ts";
import { TOOLS, type ToolSpec } from "./tools.ts";

type Run = (args: readonly string[], stdin?: string) => Promise<KhazadRun>;

function toResult({ stdout, stderr, exitCode }: KhazadRun) {
	const text = stdout.trim() === "" ? stderr.trim() : stdout.trim();

	return { content: [{ type: "text" as const, text }], isError: exitCode !== 0 };
}

function register(server: McpServer, spec: ToolSpec, run: Run): void {
	server.registerTool(
		spec.name,
		{
			description: spec.description,
			inputSchema: spec.input,
			annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async (input) => {
			const { args, stdin } = spec.invocation(input);

			return toResult(await run(args, stdin));
		},
	);
}

/**
 * The MCP server with its five read-only tools bound to the khazad CLI. Contract: a tool result is the
 * `--json` envelope as text, `isError` set when the run failed (usage, unsafe target, database).
 * `run` is the child process runner, replaceable only by tests.
 */
export function createServer(run: Run = runKhazad): McpServer {
	const server = new McpServer({ name: "khazad", version: "0.0.0" });

	for (const spec of TOOLS) register(server, spec, run);

	return server;
}
