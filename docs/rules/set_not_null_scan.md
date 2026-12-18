# set_not_null_scan

A migration sets NOT NULL on an existing column: the table is read in full under ACCESS EXCLUSIVE.

## Why it is slow

`ALTER COLUMN ... SET NOT NULL` must prove no row holds NULL. Without a validated `CHECK (col IS NOT NULL)` it reads the whole table while the ACCESS EXCLUSIVE lock blocks reads and writes.

## Reading it in the plan

No plan: the change shows `AccessExclusiveLock`, scan `yes`. A CHECK validated earlier in the folder (added valid, or `NOT VALID` then `VALIDATE CONSTRAINT`) turns the change into `set_not_null_checked`, scan `no`.

## Fix with Drizzle

Prove it first under a lighter lock, then set it:

```sql
ALTER TABLE "users" ADD CONSTRAINT "users_nickname_not_null" CHECK ("nickname" IS NOT NULL) NOT VALID;
ALTER TABLE "users" VALIDATE CONSTRAINT "users_nickname_not_null";
ALTER TABLE "users" ALTER COLUMN "nickname" SET NOT NULL;
ALTER TABLE "users" DROP CONSTRAINT "users_nickname_not_null";
```

`VALIDATE CONSTRAINT` takes SHARE UPDATE EXCLUSIVE: reads and writes go on. Edit the generated migration (`drizzle-kit generate --custom` or by hand), keep `.notNull()` in the schema.

## PostgreSQL versions

13 to 19: SET NOT NULL skips the scan when a validated CHECK proves it (since 12).

## Threshold

Any SET NOT NULL on a column of a table the same migration file did not create, without a validated `CHECK (col IS NOT NULL)` before it.

## Sources

- https://www.postgresql.org/docs/current/sql-altertable.html#SQL-ALTERTABLE-DESC-SET-DROP-NOT-NULL
- https://www.postgresql.org/docs/current/explicit-locking.html
- https://orm.drizzle.team/docs/kit-custom-migrations
