# @packages/agents

Turns `tools/agents/<name>/{agent.json,prompt.md}` into harness adapters and installs them. No module, no database.

- `generateAdapter` is pure and deterministic (`check:agents` compares bytes): no date, no absolute path, no map iteration order in the output.
- Codex models live in `CODEX_MODEL_BY_TIER` only, with the doc URL they were read from; Codex custom agents cannot set sandbox or approvals, so read only and no subagents are instruction text there.
- A file is ours when it is a link into a `tools/agents/generated` directory or holds the generated marker line where `generateAdapter` writes it (`TOML_MARKER` first line, `MARKDOWN_MARKER` right after the frontmatter); the installer never replaces anything else without `force` nor writes into the generated directory itself, and writes through a temp file renamed over the target.
- Zod is allowed here (spec validation), see the root `AGENTS.md`.
