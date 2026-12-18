# duplicate_index

Two indexes with the same method, columns, operator classes, options and predicate: one of them is dead weight.

## Why it is slow

Both indexes are maintained on every write and both take space, while the planner only needs one of them.

## Reading it in the plan

Not a plan node: a schema finding on the index to drop. It names the index it duplicates (`duplicate_of`) and carries `size`.

## Fix with Drizzle

Remove the `index("name").on(...)` line of the reported index, then `drizzle-kit generate` writes the `DROP INDEX`. The kept one is the primary key, the unique index or the first by name. A primary key or an index backing a constraint is never the one reported, a unique index only when the other one is unique too.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires for each pair that agrees on table, method, key columns and included columns, operator classes, collations, options, predicate and expressions, where the reported index is not a primary key and backs no constraint, is non-unique or has a unique partner, and the other one is valid; one finding per reported index.

## Sources

- https://www.postgresql.org/docs/current/indexes-multicolumn.html
- https://orm.drizzle.team/docs/indexes-constraints
- https://www.postgresql.org/docs/current/catalog-pg-index.html
