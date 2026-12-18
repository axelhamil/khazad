# KZD-02 Project state .khazad/ (baseline and run ledger)

Epic E1 Project config and state. Size M. Phase 2.

## Why

khazad forgets everything between runs, so a PR check cannot say what the branch changed and an agent re-investigates queries already judged fine. Claude-BugHunter keeps per-target memory (findings and negatives) used to skip dead work (gap 3). The ledger is the substrate of diff, `--fail-on new` and autopilot resume.

## Scope

- `.khazad/` layout: `baseline.json` (accepted findings by stable fingerprint, queries checked fine), `runs.jsonl` append-only ledger (one JSON line per run, `schemaVersion`, command, rule ids, fingerprints, verdicts, timestamp).
- Stable finding fingerprint (rule id, normalized statement or location, table), documented as contract.
- `khazad baseline accept <fingerprint>|--all-current`, `baseline list`, `baseline prune` (drops entries no longer reproducible).
- Writes are atomic (temp file then rename); a corrupt line is skipped and reported, never fatal.
- Commands write a ledger line only with `--record` or when the config enables it.

## Out of scope

- Diffing runs (KZD-03)
- Remote or shared state
- Storing query results or parameter values (privacy: fingerprints and ids only)

## Acceptance criteria

- [x] A test appends two runs and reads both back; a truncated last line is skipped with a warning.
- [x] Fingerprint is identical across two runs of each `bench/` defect (`pnpm bench:run` stays 0 false alarm, 0 false keep).
- [x] `baseline accept` then `baseline list` round trips in a temp dir; `prune` removes a fixed finding, tested.
- [x] `.khazad/` is in the repo `.gitignore` template that `khazad init` suggests, with the baseline file documented as committable.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-01: state dir and ignore rules come from the config

## Touches

new `modules/state` (domain, application, infrastructure file store), `apps/cli` commands, `packages/contract` (ledger line schema).

## Risks and notes

- Fingerprint stability decides baseline usefulness: any change to normalization invalidates every baseline, so version it.
- Concurrent runs on one dir: lock file or last-writer rules must be stated.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
