# MCP server

`khazad mcp` gives khazad to any MCP client as tools: diagnose a slow query, find an index, prove a rewrite, audit health and security. It ships in the npm package and talks over stdio. The only requirement is [Bun](https://bun.sh) 1.4.4 or later, and a release after 0.1.1.

It works on a local database only, rolls every run back and refuses statements that write unless you start it with `--allow-writes`.

## Which database

The server finds the database like every khazad command, in the project it runs in: `database.url` of `khazad.config.ts`, then the `DATABASE_URL` variable, then `.env`. If one of them already names your local database, there is nothing to pass.

Otherwise set `DATABASE_URL` in the client, as in the examples below. The agent never chooses the database: no tool input names one. A host that is not local is refused before connecting, and a managed server or a replica behind a local address before anything runs. The agent is told to ask you for a local one.

The project is the folder the client starts the server in. A client with no project folder, such as Claude Desktop, needs `--project /path/to/project`.

## Claude Code

```sh
claude mcp add khazad -e DATABASE_URL=postgres://postgres:khazad@localhost:5432/app -- bunx khazad mcp
```

To share it with the team, commit a `.mcp.json` at the root of the project, with no URL in it:

```json
{
  "mcpServers": {
    "khazad": { "command": "bunx", "args": ["khazad", "mcp"] }
  }
}
```

Or as a plugin: `claude plugin marketplace add axelhamil/khazad`, then `claude plugin install khazad-mcp@khazad`.

## OpenCode

```sh
opencode mcp add khazad --env DATABASE_URL=postgres://postgres:khazad@localhost:5432/app -- bunx khazad mcp
```

Or in `opencode.json` (OpenCode V2):

```json
{
  "mcp": {
    "servers": {
      "khazad": {
        "type": "local",
        "command": ["bunx", "khazad", "mcp"],
        "environment": { "DATABASE_URL": "{env:DATABASE_URL}" }
      }
    }
  }
}
```

With the khazad plugin, the option `"mcp": true` declares the server for you, see [plugins](plugins.md#mcp-server).

## Codex

```sh
codex mcp add khazad --env DATABASE_URL=postgres://postgres:khazad@localhost:5432/app -- bunx khazad mcp
```

Codex stops a tool call after 60 seconds by default, too short for a slow query. Raise it in `~/.codex/config.toml`:

```toml
[mcp_servers.khazad]
command = "bunx"
args = ["khazad", "mcp"]
env_vars = ["DATABASE_URL"]
tool_timeout_sec = 200
```

`env_vars` forwards the variable of your shell; use `env = { DATABASE_URL = "..." }` to write the value instead.

## Cursor

In `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "khazad": {
      "command": "bunx",
      "args": ["khazad", "mcp", "--project", "${workspaceFolder}"],
      "env": { "DATABASE_URL": "${env:DATABASE_URL}" }
    }
  }
}
```

## VS Code

Copilot reads the `.mcp.json` at the root of the workspace, the same file as [Claude Code](#claude-code). For every workspace, put the same content in `~/.copilot/mcp-config.json`. The older `.vscode/mcp.json` belongs to the Local harness, which VS Code removes in February 2027.

## Claude Desktop

In `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`, Windows: `%APPDATA%\Claude\`), then restart the app:

```json
{
  "mcpServers": {
    "khazad": {
      "command": "/absolute/path/to/bunx",
      "args": ["khazad", "mcp", "--project", "/path/to/project"],
      "env": { "DATABASE_URL": "postgres://postgres:khazad@localhost:5432/app" }
    }
  }
}
```

A desktop app does not read your shell profile, hence the absolute path: `which bunx` prints it.

## Tools

| Tool | What it does |
| --- | --- |
| `probe` | Facts of the database: version, settings, extensions, largest tables |
| `statements` | The costliest statements of `pg_stat_statements`, with the age of its counters |
| `investigate` | The full dossier on one slow query: tables, indexes, statistics, measures, findings |
| `explain` | One query measured: first run, warm medians, buffers, plan |
| `advise-index` | The best index for a query, built for real and rolled back |
| `compare` | Your own index or rewrite, before and after, with a keep or reject verdict |
| `verify` | The last check of a fix: same rows read, in the same order, or changed, no regression on other parameters, write cost |
| `audit` | Unused, duplicate and invalid indexes, missing foreign key indexes, bloat |
| `security` | Every security rule: Drizzle code, migrations, catalog, CVEs |
| `migrations-lint` | The lock and rewrite of each migration, and the safer SQL |
| `rules` | What a finding means and how to fix it |

Each tool runs the CLI command of the same name and returns its `--json` result, cut with a note above about 10,000 tokens. Runs go one at a time, since two measures at once disturb each other, and stop after 3 minutes.

## Writes

A statement that writes or locks rows is refused by default, and no tool input can allow it. A write hidden in a function is refused by PostgreSQL itself: the transaction is read only when your query and its rewrite run, also after `compare`, `verify` or `advise-index` built an index in it. To measure an `INSERT`, `UPDATE`, `DELETE`, `MERGE` or `SELECT ... FOR UPDATE`, add `--allow-writes` to the command that starts the server:

```sh
claude mcp add khazad -- bunx khazad mcp --allow-writes
```

`explain`, `investigate`, `compare`, `verify` and `advise-index` then run the statement for real and roll it back. `verify` keeps a rewritten write only when it changes the same rows to the same content. The tools are marked destructive in that mode, so a client that asks before such calls will ask.

## What the server does not do

- It never applies a fix: the agent gives you the SQL.
- It runs no Drizzle or Prisma snippet, setup script or file an agent names: that would be arbitrary code. Use the CLI, or the agents of the [plugins](plugins.md).
- It does not protect from every side effect of explicit SQL. A read only transaction refuses `setval`, not `dblink_exec` or `pg_terminate_backend`: see the [threat model](../SECURITY.md#mcp-server).

## When it does not start

Run the command of your client in a terminal, from the project. `khazad mcp` says it is waiting for a client: the server is fine, stop it with Ctrl+C. Then `bunx khazad probe` shows whether the database is found and accepted.
