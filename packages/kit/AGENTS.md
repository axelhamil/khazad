# @packages/kit

Command contract, option helpers, `KhazadError`, value readers, number formatting, SQL tokenizer, VERBOSE plan column references. Depends only on the `Ui` and `Progress` types of `@packages/tui` (in `CommandContext`), so a module's pure `domain/` can use all of it; tables and sections are drawn by the `Ui`.

- `Command<TSession>` is generic so the kit does not import `@packages/pg` (which depends on the kit); modules write `Command<Session>`.
- Every export has a JSDoc stating its contract.
- Error classes carry the exit code through their `kind`: a guard refusal is `UnsafeTargetError`, bad arguments or unrunnable input `UsageError`, server failures `DatabaseError`; a plain `KhazadError` is a runtime error (exit 4). A wrapper around a server call keeps it a `DatabaseError`.
- The SQL tokenizer and the plan column reader are PostgreSQL text helpers, yet they stay here, not in `@packages/pg`: they are pure functions a `domain/` needs (`domain-is-pure` forbids `pg`, which opens connections).
- `plan-columns.ts` is the one reader of `alias.column` references in VERBOSE plans (measure's investigate facts, the index advisor's column uses): a module that needs plan columns extends it, never re-tokenizes plan text.
- `files.ts` (`ancestors`, the one walk up the directories; `writeAtomic`, `writeJson`), `repo-modules.ts` (resolve and import the target repo's own packages), `call-sites.ts` and `query-groups.ts` serve the snippet capture of the ORM modules; the first three touch the filesystem and the stack, so a `domain/` never imports them.
- `fingerprint.ts` is the one recipe of statement and finding fingerprints (`docs/state.md`); a change to it bumps `FINGERPRINT_VERSION`, since every stored baseline depends on it.
- `tenant-columns.ts` is the one matcher of tenant entries (`col`, `table.col`, `schema.table.col`): verify's largest tenant, `audit --security` and `security` all read `--tenant-column` through it.
