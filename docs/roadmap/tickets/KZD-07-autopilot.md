# KZD-07 khazad autopilot: resumable deterministic pipeline

Epic E3 Workflows. Size L. Phase 4.

## Why

BugHunter's autopilot chains recon, hunt, validate and report with a deterministic engine around headless agents (gap 1). khazad's equivalent: the engine does statements top N, investigate, advise-index, verify and report in a fixed order; the agent only analyzes and proposes. Resumable so a long audit survives interruption.

## Scope

- `khazad autopilot [--top N] [--resume]`: stages statements, investigate, advise-index, verify, report, each stage writes its result to `.khazad/` and is skipped on resume when done.
- Agent hooks are explicit: the engine builds a per-query dossier file, the agent writes its analysis file, the verifier agent judges the proposal; the engine stores the verifier's verdict.
- Stage failures are typed and non-fatal for other queries; exit codes follow the contract.
- `/khazad-autopilot` command source.

## Out of scope

- Spawning agent processes headlessly (the command orchestrates in the harness; a `--headless` runner is a later idea)
- Auto-applying fixes: never

## Acceptance criteria

- [ ] Test with a fake agent port: interrupt after stage 2, `--resume` skips stages 1 and 2 and completes (call counts asserted).
- [ ] Test: a failing query does not abort the others and appears as a typed failure in the report.
- [ ] Run on `fixtures/drizzle-app` end to end produces the report file from KZD-09, committed nothing, database rolled back (`pg_stat_database.xact_commit` unchanged check).
- [ ] `pnpm check:agents` passes with the new command.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-01: config
- KZD-02: resume and ledger
- KZD-06: ships `/khazad-autopilot`
- KZD-08: verify stage
- KZD-09: report stage
- KZD-26: stored verdict is the verifier's

## Touches

new `modules/autopilot`, `apps/cli`, `tools/agents`; consumes ports from `measure`, `index-advisor`, `verify`, `report` through the composition root.

## Risks and notes

- Biggest orchestration surface: keep stages as use cases behind ports, never module to module imports.
- Cost control: `--top` default small and printed before the run.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
