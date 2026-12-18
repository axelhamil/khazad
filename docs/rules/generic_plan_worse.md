# generic_plan_worse

The generic plan of a prepared statement reads far more than the custom plan: pin custom plans or index for every value.

## Why it is slow

A prepared statement is planned with its parameter values for its first executions, then the server may switch to one generic plan reused for all values. For a skewed column the generic plan can be much worse for the common value.

## Reading it in the plan

`investigate` measures both modes: the finding carries `custom_buffers` and `generic_buffers`, and the two plan shapes differ.

## Fix with Drizzle

Set `plan_cache_mode = force_custom_plan` for the role or the statement's transaction, or add an index that serves every parameter value. Drivers that use prepared statements (postgres-js, node-postgres named queries) expose the switch after 5 executions.

## PostgreSQL versions

12 to 19: `plan_cache_mode` (auto, force_custom_plan, force_generic_plan) exists. 16 to 19: `EXPLAIN (GENERIC_PLAN)` plans a parameterized query without values.

## Threshold

Fires when the shapes differ and the generic median buffers exceed 1.5 times the custom ones (`GENERIC_WORSE_FACTOR`).

## Sources

- https://www.postgresql.org/docs/current/runtime-config-query.html#GUC-PLAN-CACHE-MODE
- https://www.postgresql.org/docs/current/sql-prepare.html
- https://www.postgresql.org/docs/current/release-12.html
