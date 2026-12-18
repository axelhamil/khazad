# KZD-22 Eval on a real open-source Drizzle app and end-to-end agent eval

Epic E9 Eval. Size L. Phase 5.

## Why

BugHunter's eval harness runs on a real app (Juice Shop) in CI, while khazad's bench uses planted defects only (gap 9). A real app finds false alarms planted fixtures cannot, and an agent eval measures what users actually get: precision of proposals and token cost.

## Scope

- Pick one open-source Drizzle + Postgres app at a pinned commit (license checked, choice justified in the ticket plan), vendored as a script that clones and seeds it, not copied.
- Deterministic part in CI: engine findings on the real app compared with a committed expected set; new false alarm fails.
- Agent part, run on demand or scheduled: autopilot with a pinned model, metrics: proposals kept by the verifier, precision against a hand labeled set, tokens and cost per query; results written as a table, never gating a PR.

## Out of scope

- Gating PRs on a paid agent run
- Multiple apps

## Acceptance criteria

- [ ] `pnpm eval:real` clones the pinned commit, runs the engine, prints `detected N/N, falseAlarms 0` against the committed expectations. Harness done; the measured score is `detected 16/18, falseAlarms 6 (known 6, new 0)`: the misses and false alarms are real and reported as measured (docs/eval/real-app.md), the gate fails on new ones only.
- [x] CI job runs it on `main` and nightly; a seeded extra finding in a test makes it fail.
- [x] Agent eval produces a results file with precision and tokens, schema validated; no secret required for the deterministic part.
- [x] The labeled set and its method are documented.
- [x] Adds a planted defect and a control to `bench/`; `pnpm bench:run` prints `falseAlarms 0, falseKeeps 0` and every new defect detected.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-07: autopilot is what runs end to end
- KZD-26: verifier precision is measured
- KZD-30: the eval runs `khazad security` too and reports its precision on the real app

## Touches

`bench/` (second harness or mode), `.github/workflows/`, `docs/`.

## Risks and notes

- Upstream app changes: pin the commit and never float it.
- Agent eval cost and nondeterminism: report as a trend, never as a gate.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
