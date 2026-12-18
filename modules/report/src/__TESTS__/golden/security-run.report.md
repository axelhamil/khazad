# khazad report: security

Queries and plan excerpts are copied from the run as recorded: they can contain query literals, review before sharing.

## Summary

| Severity | Findings |
| --- | --- |
| error | 3 |
| warning | 2 |
| note | 1 |

## Security

- **critical** `app_role_superuser` (catalog, environment) on postgres: postgres: superuser skips every privilege and RLS policy: connect the app with a NOSUPERUSER role; a fact of this server: check the prod role and settings by hand
- **critical** `sql_raw_dynamic` (code) on sql.raw(query) at src/security/concatenated-query.ts:10: sql.raw() inserts its argument as SQL text unescaped: pass values through the sql`` template (parameters) and pick identifiers or keywords from a fixed list
- **high** `rls_disabled` (migration) on notes at drizzle/0002_security_defects.sql:1: notes: its policies stop applying, every role that can read it sees every row: keep RLS enabled
- **medium** `public_table_grant` (migration) on TABLE "notes" at drizzle/0002_security_defects.sql:3: TABLE "notes": every role, present and future, gets these privileges: grant them to the app role instead
- **medium** `sql_identifier_dynamic` (code) on sql.identifier(table) at src/security/identifier-dynamic.ts:8: sql.identifier() from a variable lets the caller choose the table or column: map the input to an allowlist of names first
- **low** `sensitive_column_plain_text` (catalog, schema) on public.accounts.password: public.accounts.password (text): a secret stored as plain text: store a hash or encrypt it (pgcrypto, app side); follows the migrations to prod

## Skipped

- not checked: drizzle_orm_vulnerable_version: no drizzle-orm resolves from /work/app: run the repo's install, or point --repo at the package using Drizzle
