# KZD-36 Autopilot drives the agent CLI to the report

Epic E3 Workflows. Size L. Phase 6.

## Why

`khazad autopilot` alone stops at "awaiting analysis" and expects a hand written `analysis.json`: a human cannot use it without a harness session around it. One command must run to `report.md`.

## Scope

- `khazad autopilot [--agent auto|claude|codex|opencode|none] [--model M]`: `auto` (default) picks the first agent CLI on `PATH` (claude, then opencode). Codex is refused with its reason: `codex exec` cannot select an installed agent and its sandbox refuses the database socket (checked with `codex sandbox`); inside Codex the `$khazad-autopilot` skill stays the way. At each judgment hook khazad spawns that CLI headless with the installed `sql-optimizer` (analysis) or `sql-verifier` (verdict) agent, the dossier paths in the prompt, its tools limited to `khazad` and reading files; it reads the JSON answer, validates it with `AnalysisSchema` or `VerifierVerdictSchema`, writes `analysis.json` or `verdict.json` itself and goes on until `report.md`.
- The agents stay read only: khazad writes the agent files, the agent gets no write path at all. Its `khazad` is a shim in the run directory (the same binary), with the `--url` of the autopilot forced when one was given, so it sees the guarded local database only.
- Agents not installed for the harness: usage error naming `khazad install --harness <h>`, before any stage runs.
- `--agent none`, no agent CLI on `PATH`, or `auto` inside a harness session (Claude Code, Codex, OpenCode): today's behaviour, and the stop message names the ways on (install an agent CLI, `/khazad-autopilot` in a harness, or write the files then `--resume`). `/khazad-autopilot` passes `--agent none`.
- A failed agent call (exit, timeout, answer off the contract) is the query's typed failure at its hook; `--resume` asks the agent again.
- Live progress: query, hook, agent CLI and agent, elapsed seconds of the call. `--json`: same contract plus the optional `agent` key (CLI, model, calls, tokens and cost as the CLI reported them), also in `report.md`.
- Shared with `bench/agent-eval.ts`: the Claude Code usage parsing moves to `@packages/agents/headless`.

## Out of scope

- Auto applying fixes: never.
- Installing agents on the user's behalf: khazad names the command, the user runs it.

## Acceptance criteria

- [x] Tests first, fake agent CLIs on `PATH`: one per harness (argv, answer parsing, usage), a failed agent call then `--resume` succeeds, no agent CLI found, agents not installed, inside a harness session.
- [x] CLI test against a real database with a fake `claude`: one invocation reaches `report.md`, nothing committed.
- [x] One real run with the owner's `claude` CLI on `fixtures/drizzle-app` (Sonnet), its report summary in the PR.
- [x] `/khazad-autopilot` passes `--agent none`; `pnpm check:agents` passes.
- [x] README, `--help`, `SECURITY.md` and `modules/autopilot/AGENTS.md` updated.

## Depends on

- KZD-07: autopilot.
- KZD-34: autopilot on normalized statements.

## Touches

`modules/autopilot`, `packages/agents` (headless), `packages/contract` (autopilot output and files), `apps/cli` (binding, entry path), `tools/agents/commands/khazad-autopilot`, `bench/agent-eval.ts`, `README.md`, `SECURITY.md`.
