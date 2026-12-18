# tools/agents

Agent sources and their generated adapters. One directory per agent: `agent.json` (validated by `AgentSpecSchema` of `@packages/agents`) and `prompt.md`, the harness neutral prompt.

- `prompt.md` names capabilities (read files, search file contents, run a shell command, Context7 when available, else `curl`), never a harness tool: `prompt-neutral.test.ts` greps it against `HARNESS_TOOL_DENYLIST`. What a harness calls its tools goes in its adapter template (`packages/agents/src/generate.ts`).
- `generated/{claude,opencode,codex}/` is written by `bun infra/checks/check-agents.ts --write` and committed; never edit it by hand, `check:agents` fails on any drift (edited, missing or stale file).
- The Claude Code adapter of `sql-optimizer` must stay equivalent to the hand written agent it replaced: same frontmatter values, same rules.
- `commands/<name>/{command.json,prompt.md}` are the slash commands (`khazad-audit`, `khazad-pr`, `khazad-slow`), validated by `CommandSpecSchema`, neutral like agent prompts (same denylist test), generated into `generated/commands/<harness>/`: a Claude Code and an OpenCode command file, a Codex skill folder (`<name>/SKILL.md`; Codex custom prompts are deprecated). Codex cannot enforce read only, the adapter says it in text. Command names are public: the `khazad-` prefix is fixed.
- The prompt stays small: it sends the agent to `khazad rules <rule_id>` for the ids of its dossier and holds no fiche text (`infra/checks/agent-prompt.test.ts`). Every generated file must fit `TOKEN_BUDGET` of `@packages/agents/token-budget` (chars / 4, a ratchet): `check:agents` fails above it; shorten the prompt, raise the constant only with a reason in the commit.
- Install with `khazad install --harness claude|opencode|codex` (agent and commands; `agents install` is the alias; symlinks into this directory from a checkout, `--copy` otherwise).
