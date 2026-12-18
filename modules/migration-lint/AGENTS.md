# @modules/migration-lint

`migrations lint [dir]`: reads drizzle-kit SQL migrations, no database session, no port.

- `domain/lock-table.ts` is the single truth of what a change locks, rewrites and reads: the lint never hardcodes a lock. Each entry carries the sample statement the trace runs; an entry has a `rule` exactly when it reads or rewrites under a lock that blocks writes (`lock-table.test.ts`). A new rule is a new entry plus its classification in `domain/migration-review.ts`.
- `__TESTS__/lock-table.trace.test.ts` runs every entry on `postgres:<major>-alpine` (setup committed, statement in a transaction, own `pg_locks`, `relfilenode`, `pg_stat_xact_user_tables.seq_scan`, rollback): `KHAZAD_TRACE_PG` lists the majors (default 13 and 18), `.github/workflows/migration-trace.yml` runs 13 to 19. A changed lock behavior fails it: fix the table, never the tracer.
- An entry with `since` applies from that major (virtual generated columns, 18); on an older major the change has no lock (null), never a guessed one.
- Changes on a table created earlier in the same file are never flagged (empty table). Column types and validated `CHECK (col IS NOT NULL)` carry over from earlier files, in folder order, so a type change or SET NOT NULL is judged on what the folder declared.
- Parsing uses the kit tokenizer (`domain/sql-cursor.ts`), not a PostgreSQL parser: an unknown statement is listed with `kind: null`, never flagged.
