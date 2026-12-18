# KZD-26 Adversarial read-only sql-verifier agent

Epic E4 Verification. Size M. Phase 3.

## Why

Split from the verify ticket. BugHunter's verifier tries to break each finding and the stored severity is the verifier's, not the hunter's (gap 5). An agent proposing an index is biased toward it; a second read-only agent that tries to find the parameter, tenant or write pattern where it fails keeps proposals honest.

## Scope

- New agent source `sql-verifier` in `tools/agents`, read-only, generated for Claude Code, OpenCode, Codex (states the Codex limit in the instructions).
- Input: proposal plus `khazad verify` output; it may call `khazad verify`, `explain`, `stats`, `rules`; it outputs a typed verdict (confirmed, downgraded, rejected) with the counterexample.
- The stored verdict in the ledger is the verifier's; the contract carries both `proposed` and `verified`.

## Out of scope

- Headless spawning (KZD-07 orchestrates)
- Running the verifier on findings other than proposals

## Acceptance criteria

- [ ] `pnpm check:agents` passes; the adapter has no write or edit permission (test per harness).
- [ ] Contract fixture with a `verified` verdict validates; a proposal without a verifier verdict is marked `unverified` in the report (test in KZD-09 renderer).
- [ ] Prompt under the token budget of KZD-05.
- [ ] Manual adversarial run recorded in the PR on the verify bench defect (proposal rejected).
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-05: same on-demand fiche loading
- KZD-08: starts from deterministic verify facts

## Touches

`tools/agents`, `packages/agents`, `packages/contract`.

## Risks and notes

- Agent behavior cannot be gated deterministically: only structure is tested here, quality is measured in KZD-22.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
