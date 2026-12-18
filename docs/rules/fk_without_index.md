# fk_without_index

A foreign key whose referencing columns have no index starting with them: deletes and updates of the parent scan the child.

## Why it is slow

Each delete or update of a referenced row checks the referencing table for rows that point to it. Without an index that check reads the whole table, and joins on the key scan it too.

## Reading it in the plan

Not a plan node: a schema finding on the constraint. It lists the referencing columns and the referenced table. At runtime it shows as `trigger_time` on a delete.

## Fix with Drizzle

Add the index to the table, with the repo's property names (given by `--repo`, rendered by the repo's drizzle-kit), then `drizzle-kit generate`:

```ts
index("orders_user_id_idx").on(table.userId)
```

Without `--repo` the finding names the columns only.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires when no valid, non-partial index has the foreign key columns as its leading key columns, in any order. Whether the parent is ever deleted from or the child joined is not known: check before adding the index.

## Sources

- https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-FK
- https://orm.drizzle.team/docs/indexes-constraints
- https://www.postgresql.org/docs/current/indexes-multicolumn.html
