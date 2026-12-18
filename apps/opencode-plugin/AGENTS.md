# apps/opencode-plugin

The OpenCode V2 plugin: the `.` export of the published `khazad` package (bundled as `opencode-plugin.js`), or this folder as a local `plugins` entry from a checkout. Both must keep working: the root comes from `findPackageRoot`, never from a `..` path.

- It registers what `tools/agents/generated` holds and adds no prompt of its own.
- `src/opencode.ts` types only the API used, checked against the version it names; check it again on an OpenCode major.
- No default model: providers differ per user, so the agents inherit the calling session's; only the `model` option sets one.
- The MCP server is an option (`mcp`), off by default: the agents already measure with the CLI, and the same tools twice would blur which to use.
- The shell hook prepends `bin/` so `khazad` is the plugin's version, except in a session `khazad autopilot` spawned (`KHAZAD_AGENT_ENV`): there the first `khazad` on `PATH` carries the database URL.
- Agent and command files in the user's config win over the plugin (seen on 2.6.4): `khazad install --uninstall` exists for that.
