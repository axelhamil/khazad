# KZD-09 Report templates: markdown report and PR comment

Epic E5 Reporting and CI. Size M. Phase 1.

## Why

BugHunter ships report templates per platform (gap 1). khazad's JSON contract is complete but a human or a PR needs a readable rendering. Rendering is deterministic from the contract, so it is testable without an agent and shared by autopilot and the GitHub Action.

## Scope

- `khazad report <run.json|ledger run>` renders markdown: summary, findings by severity, plan excerpts, proposals with verdicts, Drizzle fix lines.
- `--format pr-comment`: short, collapsible sections, marker comment for upsert, size capped under the GitHub comment limit.
- Templates are pure functions of the contract (golden files in tests).

## Out of scope

- Posting the comment (KZD-10)
- DOCX or other formats

## Acceptance criteria

- [x] Golden-file tests for report and PR comment from a fixture contract.
- [x] Test: output is byte-identical across two renders of the same input.
- [x] Test: a 1000-finding input stays under the size cap with a stated truncation notice.
- [x] Contract fixtures validate against the schema.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- None.

## Touches

new `modules/report`, `apps/cli`, `packages/contract` (fixtures).

## Risks and notes

- Rendering plan text may leak query literals: render parameters only if the contract already carries them, and say so.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
