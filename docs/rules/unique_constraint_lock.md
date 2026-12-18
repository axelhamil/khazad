# unique_constraint_lock

A migration adds a UNIQUE or PRIMARY KEY constraint: its index is built under ACCESS EXCLUSIVE.

## Why it is slow

`ADD CONSTRAINT ... UNIQUE` (or `PRIMARY KEY`) builds a unique index while holding ACCESS EXCLUSIVE: no read or write reaches the table until every row is indexed.

## Reading it in the plan

No plan: the change shows `AccessExclusiveLock`, scan `yes`. `ADD CONSTRAINT ... USING INDEX` of an index already built is a catalog change and is not flagged.

## Fix with Drizzle

Build the index concurrently as its own step, outside the migrator transaction, then attach it:

```sql
CREATE UNIQUE INDEX CONCURRENTLY "users_email_unique" ON "users" ("email");
ALTER TABLE "users" ADD CONSTRAINT "users_email_unique" UNIQUE USING INDEX "users_email_unique";
```

Keep `.unique()` (or `unique()` in the table config) in the schema.

## PostgreSQL versions

13 to 19: same lock and scan, traced by the lock table.

## Threshold

Any `ADD CONSTRAINT ... UNIQUE` or `PRIMARY KEY` without `USING INDEX` on a table the same migration file did not create.

## Sources

- https://www.postgresql.org/docs/current/sql-altertable.html#SQL-ALTERTABLE-DESC-ADD-TABLE-CONSTRAINT-USING-INDEX
- https://www.postgresql.org/docs/current/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY
- https://orm.drizzle.team/docs/indexes-constraints
