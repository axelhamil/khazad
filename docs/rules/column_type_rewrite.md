# column_type_rewrite

A migration changes a column type in a way that rewrites the table under ACCESS EXCLUSIVE.

## Why it is slow

`ALTER COLUMN ... SET DATA TYPE` holds ACCESS EXCLUSIVE and, unless the new type is binary coercible, rewrites every row and rebuilds every index of the table. `integer` to `bigint` rewrites; `varchar(40)` to `varchar(80)` or `text`, or `numeric(10,2)` to `numeric(12,2)`, does not.

## Reading it in the plan

No plan: the change shows `AccessExclusiveLock`, rewrite `yes`. khazad reads the old type from the earlier migrations of the folder; a column it never saw, a `USING` clause or a shrink counts as a rewrite. `timestamp` to `timestamptz` rewrites unless the session TimeZone is UTC, so it is flagged.

## Fix with Drizzle

Add a column of the new type, fill it in batches and keep it in sync with a trigger, then swap in one short transaction:

```sql
ALTER TABLE "users" ADD COLUMN "score_new" bigint;
-- backfill in batches, trigger to copy new writes
ALTER TABLE "users" DROP COLUMN "score";
ALTER TABLE "users" RENAME COLUMN "score_new" TO "score";
```

In the schema, change the column builder (`integer()` to `bigint({ mode: "number" })`) once the swap is done.

## PostgreSQL versions

13 to 19: same rules for binary coercible changes, traced by the lock table.

## Threshold

Any type change that is not one of: same type, `varchar` widened or to `text`, `text` to unbounded `varchar`, `numeric` precision widened at the same scale or unbounded.

## Sources

- https://www.postgresql.org/docs/current/sql-altertable.html#SQL-ALTERTABLE-NOTES
- https://www.postgresql.org/docs/current/explicit-locking.html
- https://orm.drizzle.team/docs/column-types/pg
