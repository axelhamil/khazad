# @modules/autopilot

`autopilot [--top N | --resume]`: the deterministic pipeline statements, investigate, advise-index, the agent's `analysis.json`, verify, the sql-verifier's `verdict.json`, report. No SQL of its own: every stage runs another khazad command through the `KhazadCommands` port (`apps/cli` parses its argv and runs it on the same session), the ledger goes through `ProjectState`, the agents through `AgentHooks` (the file adapter `infrastructure/agent-files.ts`, a fake in tests).

- A stage is done when its file under `<state dir>/autopilot/<run>/` parses (the command's `--json` envelope): resume skips it, never re-measures. File names and the agent file schemas are contract (`@packages/contract/autopilot`, `AUTOPILOT_FILES`), read by the `/khazad-autopilot` prompt: rename them together.
- A failing query writes `failure.json` (stage, error kind, message) and the loop goes on; `--resume` reruns it from the failed stage. Only the statements stage throws (nothing to work on). The report is written once no query waits for an agent, and rewritten only when a stage ran in this invocation.
- The stored verdict is `storedVerdict` of the sql-verifier's answer, never verify's `keep`: `verified-run.json` (the verify envelope plus `verified`) and one ledger line, written once, so a resume never records twice.
- The engine never applies a fix and never spawns an agent.
