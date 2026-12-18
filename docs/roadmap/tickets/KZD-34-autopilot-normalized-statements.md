# KZD-34 Autopilot on statements normalized by pg_stat_statements

Epic E3 Workflows. Size M. Phase 5.

## Why

The agent eval of KZD-22 found that `khazad autopilot` failed at the investigate stage on all 5 top Drizzle statements of the real app: `pg_stat_statements` replaces every literal with `$n` (`LIMIT 1`, `on true`, `'[]'::json`), and `investigate` only derived a value for a `$n` compared with a column. The agent never got a dossier to work on.

## Scope

- A `$n` that sizes a `LIMIT`, `OFFSET` or `FETCH FIRST|NEXT` clause gets a realistic integer: `LIMIT` 10 (a page), `OFFSET` 0 (the first page).
- Any other `$n` compared with no column is typed by the server (a throwaway `PREPARE`, `pg_prepared_statements.parameter_types`): a boolean gets `true` (Drizzle's `on true`), json and jsonb `'[]'` (Drizzle's empty relation default).
- Anything else stays a usage error for that query, its type in the reason (`$1 (integer) is not compared with a column`): autopilot writes it to `failure.json` and goes on.
- Same mapping for `verify` (one mapping loop), `--help`, the agent prompt, the README and the eval report updated.

## Out of scope

- Reading the original literal back (`pg_stat_statements` drops it).
- A generic plan in place of a custom one: investigate needs values to execute.

## Acceptance criteria

- [x] Failing test first: `investigate` on the real normalized `getTeamForUser` statement (`fixtures/normalized-team-for-user.sql`) derives every `$n`; an integer literal fails with its type.
- [x] `verify` runs its hot and cold scenarios on the same statement.
- [x] On the real app (same seed and workload as `eval:agent`), `khazad autopilot --top 5` passes investigate and advise-index on all 5 statements and waits for `analysis.json`.
- [x] `pnpm eval:real` unchanged: `detected 16/18, falseAlarms 6 (known 6, new 0)`.
- [x] The known limitation is removed.

## Depends on

- KZD-07: autopilot.
- KZD-22: the eval that found it.

## Touches

`modules/measure` (param matching and mapping, investigate and verify help and text), `tools/agents/sql-optimizer`, `fixtures/`, `docs/`, `README.md`.
