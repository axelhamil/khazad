# redundant_index

An index whose key columns are a leading prefix of another valid index: the wider one serves the same lookups.

## Why it is slow

The narrow index is maintained on every write for lookups the wider index already answers.

## Reading it in the plan

Not a plan node: a schema finding on the narrow index. It names the covering index (`covered_by`) and carries `size`.

## Fix with Drizzle

Remove the `index("name").on(...)` line of the reported index, after checking the extra width of the other one does not hurt a hot query (a wider index is larger to scan). `drizzle-kit generate` writes the `DROP INDEX`. An index backing a constraint is never reported.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires when a non-unique, non-primary index without INCLUDE columns has key columns, operator classes, options and collations that are a strict leading prefix of another valid index with the same method and predicate, and backs no constraint.

## Sources

- https://www.postgresql.org/docs/current/indexes-multicolumn.html
- https://orm.drizzle.team/docs/indexes-constraints
- https://www.postgresql.org/docs/current/catalog-pg-index.html
