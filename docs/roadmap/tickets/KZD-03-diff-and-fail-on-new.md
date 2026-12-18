# KZD-03 khazad diff and baseline-aware --fail-on new

Epic E1 Project config and state. Size M. Phase 3.

## Why

A team adopting khazad on an existing codebase gets hundreds of findings and turns it off. A PR check must report only what the branch adds or worsens. Claude-BugHunter diffs manifests between runs for the same reason (gap 3). Usefulness on Drizzle code grows once KZD-19 locates findings, but it works on fingerprints without it.

## Scope

- `khazad diff <runA> <runB>` over ledger runs (ids or `last`, `baseline`): new, fixed, worsened (verdict or buffer counts beyond a stated tolerance), unchanged.
- `--fail-on new` on audit, investigate and statements: exit `1` only when a finding is not in the baseline or got worse.
- Human and `--json` output, JSON added to the contract with `schemaVersion` bump if needed.
- `/khazad-pr` command source switched to `--fail-on new`.

## Out of scope

- PR comment rendering (KZD-09)
- Fetching a base branch run from CI artifacts (KZD-10)

## Acceptance criteria

- [ ] Test: baseline accepts a defect, a second planted defect is added, `--fail-on new` exits `1` naming only the second; with both accepted it exits `0`.
- [ ] Test: a worsened finding (same fingerprint, more buffers beyond tolerance) is reported as worsened, a within tolerance one is not.
- [ ] `khazad diff` JSON validates against the contract schema (`bun test packages/contract`).
- [ ] `pnpm check:agents` passes with the regenerated command sources.
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-02: reads baseline and ledger
- KZD-06: updates the `/khazad-pr` command source to use `--fail-on new`

## Touches

`modules/state`, `apps/cli`, `packages/contract`, `tools/agents` commands.

## Risks and notes

- Buffers vary slightly across runs; the tolerance must be structural (rule ids, verdicts) first, buffers second, per the bench determinism rule.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
