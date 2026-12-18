# KZD-30 khazad security: one entry point, /khazad-security and the agent's security pass

Epic E3 Workflows. Size M. Phase 4.

## Why

The owner asked that khazad checks security as well as performance. KZD-18, 21, 27, 28 and 29 each add rules; without one entry point the user and the agent must know five commands. A single `khazad security` and a `/khazad-security` command make it one call, and the agent must report security findings even when asked about speed.

## Scope

- `khazad security [--repo] [--migrations]`: runs the code rules (18, 28), the tenant and RLS rules (21), the catalog audit (27) and the migration rules (29), one report, `--fail-on` by severity.
- `/khazad-security` command generated for the three harnesses (KZD-06 generator).
- Agent prompt: a security pass on every query it reviews (findings of these rules always reported, never traded for speed), fiches loaded on demand (KZD-05).
- Report section and PR comment section for security (KZD-09 templates), SARIF with `security-severity` so GitHub code scanning ranks them.
- `SECURITY.md` and `--help` state what is and is not checked.

## Out of scope

- New rules (they live in their own tickets)
- Dependency scanning beyond the drizzle-orm CVE table of KZD-18

## Acceptance criteria

- [x] Test: `khazad security` on `fixtures/eval/drizzle-app` reports every planted security defect of 18, 21, 27, 28 and 29 and none of their controls.
- [x] Test: `--fail-on high` exits non zero on the planted set and zero on the controls only.
- [x] `khazad install` in a temp dir installs `/khazad-security` for claude, opencode and codex; `pnpm check:agents` passes.
- [x] The generated agent prompt contains the security pass and stays under the KZD-05 token budget.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-05: fiches on demand and the token budget
- KZD-06: command generation
- KZD-09: report templates
- KZD-18, KZD-21, KZD-27, KZD-28, KZD-29: the rules it runs

## Touches

`apps/cli`, `tools/agents`, `packages/agents`, `packages/contract`, `SECURITY.md`.

## Risks and notes

- Execution: write an implementation plan first; this ticket carries no implementation plan.
