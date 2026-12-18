# index_not_concurrent

A migration builds an index on an existing table without CONCURRENTLY: writes wait for the whole build.

## Why it is slow

`CREATE INDEX` takes a SHARE lock on the table and reads every row: inserts, updates and deletes queue behind it until the build ends, then every query behind them. On a large table that is minutes of blocked writes.

## Reading it in the plan

No plan: `khazad migrations lint` reads the drizzle-kit SQL. The change shows `ShareLock`, scan `yes`, at the migration file and line of the statement. An index on a table created earlier in the same file is never flagged: the table is empty.

## Fix with Drizzle

Keep the `index()` in the schema, and build the index yourself before the migration runs:

```sql
CREATE INDEX CONCURRENTLY "users_email_idx" ON "users" USING btree ("email");
```

drizzle-kit migrate runs every pending migration in one transaction, where CONCURRENTLY fails: run it as its own step (a script before `migrate`), then edit the generated statement to `CREATE INDEX IF NOT EXISTS` (a no-op once the index exists) or remove it.

## PostgreSQL versions

13 to 19: same lock and full read, traced by the lock table.

## Threshold

Any non concurrent `CREATE INDEX` on a table the same migration file did not create.

## Sources

- https://www.postgresql.org/docs/current/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY
- https://www.postgresql.org/docs/current/explicit-locking.html
- https://orm.drizzle.team/docs/migrations
