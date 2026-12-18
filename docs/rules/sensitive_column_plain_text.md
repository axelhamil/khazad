# sensitive_column_plain_text

A column named like a secret (`password`, `token`, `secret`, `api_key`) stores plain text: a hint to review, never an error.

## Why it is a risk

A secret kept as text is exposed by every dump, replica, log of a slow query and backup. A name is only a clue, so this stays a hint (SARIF level `note`).

## Reading it in the audit

Listed under Security by `khazad audit --security`; one finding per column (`schema.table.column`) with its type. Scope `schema`. Patterns come from `--sensitive-columns` or `security.sensitiveColumns` in `khazad.config.ts`.

## How to fix

Store a hash (argon2, bcrypt, in the app or with `pgcrypto` `crypt()`), or encrypt it, and name the column after what it holds (`password_hash`). In Drizzle the column stays `text`, the value changes.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires on string category columns (`text`, `varchar`, `char`) of tables whose name contains a pattern, case insensitive, unless it also contains `hash`, `digest`, `encrypt` or `cipher`.

## Sources

- https://cwe.mitre.org/data/definitions/312.html
- https://www.postgresql.org/docs/current/pgcrypto.html
