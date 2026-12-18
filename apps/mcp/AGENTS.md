# khazad MCP server (apps/mcp)

Stdio MCP server over the khazad CLI, started by `khazad mcp` and shipped as `mcp.js` beside `khazad.js`. `src/tools.ts` holds the tools as data; `src/server.ts` the write gate, the annotations, the queue and the progress; `src/khazad-process.ts` runs the CLI.

- The server imports no module and no other app: it runs the CLI beside it as a child process with `--json`, so the URL guard, server check, config, rollback and exit codes have one copy. Never reimplement a command here; a new tool is a new `ToolSpec`.
- Each input says what it feeds in the CLI (`feeds`): `check:surfaces` reads it, so an input built any other way escapes the check. Values go glued (`--opt=value`), so one starting with a dash is never read as an option.
- A tool input never names a database URL, a file, a setup, `--analyze`, `--out` or a snippet: the client may be prompt injected (`SECURITY.md`). SQL goes on stdin or in a private temporary file, never argv; a directory stays in the project of the server.
- `--write` is added only when the server was started with `--allow-writes` and the CLI's own guard says the statement writes: a read keeps its read only transaction in both modes.
- `readOnlyHint` is false for the tools that build an index: it is rolled back, but the planner counters move.
- One run at a time: two measures at once disturb each other.
- A result is the envelope text, cut under the limits of the clients (`src/result.ts`); `isError` comes from the exit code (2, 3, 4).
- Nothing but the protocol on stdout, in `khazad mcp` too.
- `turbo.json` runs `@apps/mcp#test` after `khazad#test`: both recreate the same per-checkout throwaway containers, so two at once remove each other's database.
