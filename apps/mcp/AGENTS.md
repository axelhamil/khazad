# khazad MCP server (apps/mcp)

Stdio MCP server, read only, over the khazad CLI. `src/main.ts` connects `createServer` (`src/server.ts`) to stdio; `src/tools.ts` is the composition root: five tools (`probe`, `investigate`, `advise-index`, `audit`, `rules`), each a Zod input and a fixed argv builder.

- The server imports no module: `src/khazad-process.ts` runs `apps/cli/src/main.ts` as a child process with `--json`, so the URL guard, config, rollback and exit codes are the CLI's only copy. Never reimplement a command here; a new tool is a new `ToolSpec`.
- A tool input never names a database URL, a file, a setup, `--write`, `--analyze`, `--out` or a Drizzle snippet (a snippet is arbitrary code): the client may be prompt injected (`SECURITY.md`). Query text goes through stdin, never argv.
- A tool result is the envelope text; `isError` is set from the exit code (2, 3, 4).
- The MCP SDK and Zod are runtime dependencies allowed here only. Tests (`src/__TESTS__/`) drive the server with the SDK client over real stdio against the throwaway containers.
- `turbo.json` runs `@apps/mcp#test` after `khazad#test`: both recreate the same per-checkout throwaway containers, so two at once remove each other's database.
