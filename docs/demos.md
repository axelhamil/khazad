# Demos

The film first, then real recordings in a terminal: each a problem, the khazad run, then the fix. Pause, seek or go fullscreen; the commands and outputs are those of the run, at reading pace.

## The film

Thirteen short examples in 3 min 14 s: queries that read too much, a filter that disappears, a migration that blocks writes, an update on the wrong rows, a slow delete, two fixes khazad rejects, and khazad plugged into Codex over MCP. Every number comes from a real run on a local database, the agent sessions are real ones, and cuts are marked "…". Same film in two languages.

English:

https://github.com/user-attachments/assets/3f7d10ef-27a0-4c06-96ac-24cf4d6f2b17

Version française :

https://github.com/user-attachments/assets/d6a6eda4-996f-4073-8209-b4e74ec2f983

## Tour

Three scenes: a Drizzle N+1 found by running the code at two data scales, the security findings of code that passed review, and `advise-index` building each candidate index for real.

https://github.com/user-attachments/assets/a640febe-9622-4063-8aa1-b76e5f1722dd

## Autopilot in the terminal

`khazad autopilot` on a seeded table with a workload in `pg_stat_statements`: the pipeline stops at `awaiting analysis`, a proposal is written, `--resume` verifies it, a verdict is written, `--resume` writes the report.

https://github.com/user-attachments/assets/cb7cfa1d-13e9-4574-94bb-3405a478447c

## Autopilot in Claude Code

`/khazad-autopilot 3` in a real Claude Code session (Sonnet, one run, idle waiting cut): `sql-optimizer` proposes an index per statement, `verify` keeps all three, `sql-verifier` downgrades the `score` index (its gain needs an index-only scan), confirms the `city` index and downgrades it for the `LIMIT` query.

https://github.com/user-attachments/assets/f5d78c2e-cdbb-43c5-acae-58ffdb69cf2b
