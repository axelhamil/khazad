# add_column_rewrite

A migration adds a column that rewrites every row under ACCESS EXCLUSIVE: reads and writes wait.

## Why it is slow

Since PostgreSQL 11 a constant or stable default (`'active'`, `now()`) is stored in the catalog and the add is instant. A volatile default (`gen_random_uuid()`, `random()`, `clock_timestamp()`), a `serial`, an identity column or a `GENERATED ... STORED` column must compute a value per row: the table is rewritten while the ACCESS EXCLUSIVE lock blocks every query.

## Reading it in the plan

No plan: the change shows `AccessExclusiveLock`, rewrite `yes`. A default calling a function khazad does not know as stable or immutable counts as volatile.

## Fix with Drizzle

Add the column without its default, set the default for new rows, then backfill the old ones in batches:

```sql
ALTER TABLE "users" ADD COLUMN "api_key" uuid;
ALTER TABLE "users" ALTER COLUMN "api_key" SET DEFAULT gen_random_uuid();
UPDATE "users" SET "api_key" = gen_random_uuid() WHERE "api_key" IS NULL AND id BETWEEN 1 AND 10000;
```

Then add NOT NULL with the `set_not_null_scan` steps. In the schema, `.default(sql\`gen_random_uuid()\`)` stays; on PostgreSQL 18+ a `generatedAlwaysAs` column can be virtual (no `STORED`), which is a catalog change.

## PostgreSQL versions

13 to 19: same rewrite. 18+: a virtual generated column adds without rewrite (lock table entry `add_column_virtual_generated`).

## Threshold

Any added column with a volatile default, a serial type, an identity or a stored generated expression, on a table the same migration file did not create.

## Sources

- https://www.postgresql.org/docs/current/sql-altertable.html#SQL-ALTERTABLE-NOTES
- https://www.postgresql.org/docs/current/ddl-generated-columns.html
- https://orm.drizzle.team/docs/column-types/pg
