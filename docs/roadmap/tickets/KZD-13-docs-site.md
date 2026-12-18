# KZD-13 Docs site (GitHub Pages) from docs/ and the rule catalog

Epic E6 Distribution. Size M. Phase 2.

## Why

BugHunter has a docs site (gap 10). khazad's value is partly knowledge (rules, the safety model, workflows); a site makes the rule fiches findable and linkable from findings.

## Scope

- Static site generated from `README`, `SECURITY.md`, `docs/rules/`, `docs/roadmap/`, CLI `--help` output; deployed by a Pages workflow on release.
- Rule pages addressable by rule id; findings' fiche URL pattern documented for the contract.
- Build is deterministic and fails on broken internal links.

## Out of scope

- Custom domain
- Blog or marketing copy

## Acceptance criteria

- [ ] `pnpm docs:build` succeeds in CI and outputs one page per rule id (count asserted against `RULE_IDS`).
- [ ] Link checker fails on a seeded broken link (tested).
- [ ] Pages workflow deploys on a test branch dry run (artifact upload step green).
- [ ] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-04: rule fiches are the main content
- KZD-23: doc-count check keeps the site in sync

## Touches

new `apps/docs` or `docs/site` (decide in plan), `.github/workflows/`.

## Risks and notes

- Choosing a generator is a dependency decision; prefer a tiny one and keep dev only.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
