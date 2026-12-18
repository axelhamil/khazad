# tools/agents

Agent sources and their generated adapters. One directory per agent: `agent.json` (validated by `AgentSpecSchema` of `@packages/agents`) and `prompt.md`, the harness neutral prompt.

- `prompt.md` names capabilities (read files, search file contents, run a shell command, Context7 when available, else `curl`), never a harness tool: `prompt-neutral.test.ts` greps it against `HARNESS_TOOL_DENYLIST`. What a harness calls its tools goes in its adapter template (`packages/agents/src/generate.ts`).
- `generated/{claude,opencode,codex}/` is written by `bun infra/checks/check-agents.ts --write` and committed; never edit it by hand, `check:agents` fails on any drift (edited, missing or stale file).
- The Claude Code adapter of `sql-optimizer` must stay equivalent to the hand written agent it replaced: same frontmatter values, same rules.
- Install with `khazad agents install --harness claude|opencode|codex` (symlinks into this directory from a checkout, `--copy` otherwise).
