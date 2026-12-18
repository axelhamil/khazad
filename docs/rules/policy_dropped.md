# policy_dropped

A migration drops a row level security policy without creating it again.

## Why it is a risk

The rows the policy let a role see or write now follow the remaining policies of the table: with none left for that command, the role sees nothing; with a broader permissive policy left, it sees more than the dropped one allowed. Either way the access rule changed in a migration, not in a reviewed policy.

## Reading it in the audit

Listed under findings by `khazad migrations lint`, with the migration `file:line` of the `DROP POLICY`; the node is `<policy> on <table>`.

## How to fix

Change a policy in place in the Drizzle schema (`pgPolicy`), so drizzle-kit writes `ALTER POLICY`, or drop and create it again in the same migration:

```sql
DROP POLICY "own_rows" ON "documents";
CREATE POLICY "own_rows" ON "documents" FOR SELECT TO "app" USING ("owner_id" = current_setting('app.user_id')::int);
```

## PostgreSQL versions

13 to 19: same syntax and meaning.

## Threshold

Any `DROP POLICY` whose policy is not created again on the same table by a `CREATE POLICY` of the same migration file.

## Sources

- https://www.postgresql.org/docs/current/sql-droppolicy.html
- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://orm.drizzle.team/docs/rls
