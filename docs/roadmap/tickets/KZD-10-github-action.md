# KZD-10 GitHub Action: PR check against a service Postgres

Epic E5 Reporting and CI. Size M. Phase 4.

## Why

The PR check is the adoption path (gap 6): a team adds one step and gets SARIF in code scanning plus a comment. It must not fail on legacy findings (KZD-03) and must be reproducible (published CLI, pinned version).

## Scope

- Composite action `axelhamil/khazad` (`action.yml` at repo root or `.github/actions`): sets up Bun, runs `npx khazad@<pin>` against a service Postgres with the repo's schema applied, runs audit and investigate for changed Drizzle files.
- Uploads SARIF with `github/codeql-action/upload-sarif`, posts or updates the PR comment, exits per `--fail-on new`.
- Documented example workflow; inputs for version, config path, fail-on.
- Runs only the local-only guard compatible URL (the service container on localhost).

## Out of scope

- Fork PR secrets handling beyond a documented limitation
- Hosted service

## Acceptance criteria

- [x] A workflow in this repo uses the action against `fixtures/drizzle-app` and passes (`act` or a CI job on a test PR).
- [x] Test of the shell wrapper with a fake `khazad` (bats or bun test): exit code mapping and comment marker.
- [x] SARIF produced validates (existing ajv test) and has `uriBaseId` locations (KZD-19).
- [x] Action inputs documented, `pnpm check` clean.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-03: fail on new findings only
- KZD-09: PR comment
- KZD-12: the action installs the published CLI by pinned version; running from a checkout would need Bun and the monorepo in the user's job

## Touches

new `action.yml`, `.github/workflows/`, `docs/`; consumes `apps/cli` published package.

## Risks and notes

- Fork PRs have a read-only token: SARIF upload and comments fail; document and degrade gracefully.
- No moving `v1` tag: users pin a release tag (`v<version>`), release process in KZD-23.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
