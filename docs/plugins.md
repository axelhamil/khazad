# Plugins

The plugin puts khazad inside your agent: the `sql-optimizer` and `sql-verifier` agents, the five `/khazad-*` commands, and a `khazad` command in the agent's shell that is always the version of the plugin. Nothing to install globally; the only requirement is [Bun](https://bun.sh) 1.4.4 or later on `PATH`.

## OpenCode

Add the package to `opencode.json` (OpenCode V2) and restart:

```json
{ "plugins": ["khazad@latest"] }
```

`khazad@latest` updates itself: OpenCode checks npm on startup and every 24 hours. A bare `khazad` stays on the version first installed, `khazad@0.1.2` pins one ([OpenCode docs](https://opencode.ai/docs/plugins)).

### Model

The plugin names no model: `sql-optimizer` and `sql-verifier` run on the model of the session that calls them. To set one for both, pass the `model` option, `provider/model` with an optional `#variant`, from a provider you have configured (`opencode models` lists them):

```json
{
  "plugins": [
    { "package": "khazad@latest", "options": { "model": "anthropic/claude-opus-5-5#high" } }
  ]
}
```

`package` takes a checkout path as well. Any other form of `model` stops the plugin from loading, with the reason in the OpenCode log. Files written by `khazad install --harness opencode` follow the same rule: no model by default, `--model provider/model#variant` writes one (pass it again on a reinstall).

The plugin needs a release that exports it: 0.1.1 and earlier hold the CLI only.

### From a checkout

To run khazad from its source, point `plugins` at the plugin folder of the checkout, after `pnpm install` there:

```json
{ "plugins": ["/path/to/khazad/apps/opencode-plugin"] }
```

A `file:///path/to/khazad/apps/opencode-plugin` URL works too. The agents, the commands and `khazad` all come from the working tree; restart OpenCode after a change or a `git pull`. Use one form per account, not both.

### Coming from `khazad install`

Files written by `khazad install --harness opencode` have the same names and win over the plugin, so they would keep serving an old prompt. Remove them once:

```sh
npx khazad@latest install --harness opencode --uninstall
```

It deletes only links and copies khazad generated; a file you wrote under the same name is kept and reported. Pass the same `--dir` and `--commands-dir` as the install, if any.

## Claude Code

```sh
claude plugin marketplace add axelhamil/khazad
claude plugin install khazad@khazad
```

Claude Code leaves auto-update off for third-party marketplaces. Turn it on once: `/plugin`, **Marketplaces** tab, select `khazad` and switch auto-update on. Each khazad release bumps the plugin version, which is what Claude Code compares; `claude plugin update khazad@khazad` does it by hand ([Claude Code docs](https://code.claude.com/docs/en/discover-plugins)).

`khazad` in the agent's shell runs `bunx khazad@<plugin version>`: the first call downloads it, the next ones use Bun's cache. Coming from `khazad install`, remove the old files with `npx khazad@latest install --harness claude --uninstall`.

## MCP server

Neither plugin starts the [MCP server](mcp.md) by default. The agents already measure with the `khazad` command, which does more (ORM snippets, setups, saved runs), and the same measures offered twice would leave the model to guess which one to use. Turn it on to use khazad from the main session, without calling an agent:

- OpenCode: the option `"mcp": true` of the plugin, or `"mcp": "allow-writes"` to let it measure writes.

  ```json
  { "plugins": [{ "package": "khazad@latest", "options": { "mcp": true } }] }
  ```

- Claude Code: a second plugin of the same marketplace, `claude plugin install khazad-mcp@khazad`. It runs `bunx khazad@<plugin version> mcp`, read only, never a khazad the project holds. For writes, declare the server yourself instead, see [writes](mcp.md#writes).

## What still needs `khazad install`

- Codex: `khazad install --harness codex`.
- `khazad autopilot` started from a plain terminal, which spawns the agent itself and looks for the installed files. Inside the harness, `/khazad-autopilot` works with the plugin alone.
