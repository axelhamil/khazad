# @packages/agents

Turns `tools/agents/<name>/{agent.json,prompt.md}` into harness adapters and installs them. No module, no database.

- `generateAdapter` and `generateCommandAdapter` are pure and deterministic (`check:agents` compares bytes): no date, no absolute path, no map iteration order in the output.
- Codex models live in `CODEX_MODEL_BY_TIER` only, with the doc URL they were read from; Codex custom agents cannot set sandbox or approvals, so read only and no subagents are instruction text there.
- A file is ours when it is a link into a `tools/agents/generated` directory or holds the generated marker line where `generateAdapter` writes it (`TOML_MARKER` first line, `MARKDOWN_MARKER` right after the frontmatter); the installer never replaces anything else without `force` nor writes into the generated directory itself, and writes through a temp file renamed over the target.
- `token-budget.ts`: `TOKEN_BUDGET` and the deterministic estimator (4 characters per token, approximate on purpose) used by `check:agents`.
- Zod is allowed here (spec validation), see the root `AGENTS.md`.
- `adapter-file.ts` is the only reader of an installed Markdown adapter (YAML frontmatter, prompt), shared by `headless.ts` and `opencode-plugin.ts`: users edit these files by hand.
- `opencode-plugin.ts` parses the generated OpenCode files back into plugin API fields (strict schema): a new frontmatter key in `generate.ts` needs its field there. `uninstallAdapters` uses the same ownership test as the installer.
- Commands install through the same `installAdapters` (`sourceDir` = `generated/commands`): a file in a subfolder keeps its relative path, so a Codex skill lands as `<dir>/<name>/SKILL.md`. Default command dirs in `defaultCommandsDir` (Codex: `$HOME/.agents/skills`, read from its skills doc).
- `headless.ts`: how khazad drives an agent CLI headless (claude, opencode; codex refused, see its JSDoc): argv and the permissions that limit the agent to `khazad`, output and usage parsing (`claudeUsage` is shared with `bench/agent-eval.ts`), harness session detection, the installed agent files. A flag or permission change is a safety change: check it against the installed CLI (`--help`) and its docs, prove it by running the real CLI on a scripted local model in a throwaway home (redirections, separators, substitutions, `export`/`unset`, MCP servers, a hostile project config), and update `SECURITY.md`. OpenCode: last matching rule wins, an agent's rules come after the global ones, no match means ask.
