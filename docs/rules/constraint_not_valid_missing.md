# constraint_not_valid_missing

A migration adds a foreign key or a CHECK without NOT VALID: the table is read in full under its lock.

## Why it is slow

A new constraint is checked against every existing row. A foreign key holds SHARE ROW EXCLUSIVE on both tables (writes wait), a CHECK holds ACCESS EXCLUSIVE (reads and writes wait), for the whole scan.

## Reading it in the plan

No plan: the change shows its lock and scan `yes`. drizzle-kit emits every `references()` as `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY`; on a table created in the same migration file it is empty and never flagged.

## Fix with Drizzle

Add the constraint without checking old rows, then validate it in a later migration, under SHARE UPDATE EXCLUSIVE:

```sql
ALTER TABLE "users" ADD CONSTRAINT "users_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") NOT VALID;
-- next migration
ALTER TABLE "users" VALIDATE CONSTRAINT "users_team_id_teams_id_fk";
```

New writes are checked from the first statement on.

## PostgreSQL versions

13 to 19: same locks, traced by the lock table.

## Threshold

Any `ADD CONSTRAINT ... FOREIGN KEY` or `CHECK` without `NOT VALID` on a table the same migration file did not create.

## Sources

- https://www.postgresql.org/docs/current/sql-altertable.html#SQL-ALTERTABLE-DESC-ADD-TABLE-CONSTRAINT
- https://www.postgresql.org/docs/current/explicit-locking.html
- https://orm.drizzle.team/docs/indexes-constraints
